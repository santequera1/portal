import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import { HttpError, formatCOP } from '../utils/httpError';
import { audit, Actor } from './audit.service';
import { nextNumber, verificationCode } from './sequence.service';

export type Tx = Prisma.TransactionClient;

export const PAYMENT_METHODS = ['CASH', 'TRANSFER', 'CARD', 'CHECK', 'BALANCE'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const METHOD_LABEL: Record<string, string> = {
  CASH: 'Efectivo',
  TRANSFER: 'Transferencia / consignación',
  CARD: 'Tarjeta',
  CHECK: 'Cheque',
  BALANCE: 'Saldo a favor',
};

/**
 * Ejecuta fn en una transacción interactiva. SQLite serializa las escrituras;
 * si dos operaciones chocan (bloqueo o cadena de auditoría) se reintenta.
 */
export async function withTx<T>(fn: (tx: Tx) => Promise<T>, retries = 3): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(fn, { timeout: 20000, maxWait: 10000 });
    } catch (e: any) {
      const msg = String(e?.message || '');
      const retriable =
        msg.includes('database is locked') ||
        msg.includes('SQLITE_BUSY') ||
        (e?.code === 'P2002' && String(e?.meta?.target || '').includes('prevHash'));
      if (retriable && attempt < retries) {
        await new Promise(r => setTimeout(r, 50 * (attempt + 1)));
        continue;
      }
      throw e;
    }
  }
}

// ---------------------------------------------------------------------------
// Cuotas
// ---------------------------------------------------------------------------

export function feeNet(fee: { amount: number; discount: number }) {
  return Math.max(0, fee.amount - (fee.discount || 0));
}

/** Total pagado de una cuota (solo pagos ACTIVOS cuentan) */
export async function feePaid(tx: Tx, feeId: number): Promise<number> {
  const r = await tx.paymentAllocation.aggregate({
    where: { feeId, payment: { status: 'ACTIVE' } },
    _sum: { amount: true },
  });
  return r._sum.amount || 0;
}

/** Recalcula el estado guardado de una cuota a partir de sus pagos activos */
export async function recalcFeeStatus(tx: Tx, feeId: number) {
  const fee = await tx.fee.findUniqueOrThrow({ where: { id: feeId } });
  if (fee.status === 'VOIDED') return fee;
  const paid = await feePaid(tx, feeId);
  const net = feeNet(fee);
  const status = paid <= 0 ? 'PENDING' : paid >= net ? 'PAID' : 'PARTIAL';
  if (status !== fee.status) {
    return tx.fee.update({ where: { id: feeId }, data: { status } });
  }
  return fee;
}

/** Estado "visible": agrega OVERDUE para cuotas no pagadas con fecha vencida */
export function effectiveStatus(fee: { status: string; dueDate: Date }, now = new Date()) {
  if ((fee.status === 'PENDING' || fee.status === 'PARTIAL') && fee.dueDate < startOfDay(now)) return 'OVERDUE';
  return fee.status;
}

export function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function daysBetween(a: Date, b: Date) {
  return Math.floor((startOfDay(b).getTime() - startOfDay(a).getTime()) / 86400000);
}

/** Enriquece cuotas (con allocations+payment incluidos) con pagado/saldo/estado efectivo */
export function decorateFee<T extends { amount: number; discount: number; status: string; dueDate: Date; allocations?: Array<{ amount: number; payment?: { status: string } | null }> }>(fee: T) {
  const totalPaid = (fee.allocations || [])
    .filter(a => !a.payment || a.payment.status === 'ACTIVE')
    .reduce((s, a) => s + a.amount, 0);
  const net = feeNet(fee);
  return {
    ...fee,
    netAmount: net,
    totalPaid,
    balance: fee.status === 'VOIDED' ? 0 : Math.max(0, net - totalPaid),
    storedStatus: fee.status,
    status: effectiveStatus(fee),
  };
}

// ---------------------------------------------------------------------------
// Saldo a favor (libro derivado de los pagos, no un número editable)
// ---------------------------------------------------------------------------

export async function studentCredit(tx: Tx, studentId: number): Promise<number> {
  const [added, used] = await Promise.all([
    tx.paymentAllocation.aggregate({
      where: { feeId: null, payment: { studentId, status: 'ACTIVE', method: { not: 'BALANCE' } } },
      _sum: { amount: true },
    }),
    tx.payment.aggregate({
      where: { studentId, status: 'ACTIVE', method: 'BALANCE' },
      _sum: { amount: true },
    }),
  ]);
  return (added._sum.amount || 0) - (used._sum.amount || 0);
}

async function syncCreditCache(tx: Tx, studentId: number) {
  const credit = await studentCredit(tx, studentId);
  await tx.student.update({ where: { id: studentId }, data: { balance: credit } });
  return credit;
}

// ---------------------------------------------------------------------------
// Registro de pagos
// ---------------------------------------------------------------------------

export interface RegisterPaymentInput {
  studentId: number;
  allocations: Array<{ feeId: number; amount: number }>;
  /** Parte del pago que queda como saldo a favor */
  creditAmount?: number;
  method: PaymentMethod;
  bank?: string | null;
  reference?: string | null;
  payerName?: string | null;
  payerDocument?: string | null;
  notes?: string | null;
  /** Solo para HISTORICAL / IMPORT. En caja siempre es "ahora". */
  paidAt?: Date;
  source: 'CASHIER' | 'HISTORICAL' | 'IMPORT';
  /** Usuario que recibió el dinero (en HISTORICAL puede ser distinto del que aprueba) */
  receivedById: number;
  cashSessionId?: number | null;
  attachmentIds?: number[];
}

function normalizeRef(ref?: string | null) {
  return (ref || '').replace(/\s+/g, '').toUpperCase();
}

/**
 * Busca otro pago activo con la misma referencia bancaria.
 * Evita que el mismo comprobante de transferencia se use dos veces.
 */
export async function findDuplicateReference(tx: Tx | typeof prisma, method: string, reference?: string | null, excludePaymentId?: number) {
  const norm = normalizeRef(reference);
  if (!norm || method === 'CASH' || method === 'BALANCE') return null;
  const candidates = await tx.payment.findMany({
    where: { status: 'ACTIVE', method, reference: { not: null }, ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}) },
    select: { id: true, reference: true, amount: true, paidAt: true, studentId: true, receipt: { select: { receiptNumber: true } } },
  });
  return candidates.find(c => normalizeRef(c.reference) === norm) || null;
}

export async function registerPayment(tx: Tx, actor: Actor, input: RegisterPaymentInput) {
  const method = input.method;
  if (!PAYMENT_METHODS.includes(method)) throw new HttpError(400, 'Medio de pago invalido');

  const student = await tx.student.findUnique({
    where: { id: input.studentId },
    include: { organization: true },
  });
  if (!student) throw new HttpError(404, 'Estudiante no encontrado');
  if (!student.organizationId || !student.organization) throw new HttpError(400, 'El estudiante no tiene institucion asignada');

  const allocations = (input.allocations || []).filter(a => a.amount > 0);
  const creditAmount = Math.round(input.creditAmount || 0);
  if (creditAmount < 0) throw new HttpError(400, 'El saldo a favor no puede ser negativo');
  if (allocations.length === 0 && creditAmount === 0) throw new HttpError(400, 'Debe aplicar el pago a al menos una cuota o a saldo a favor');
  if (method === 'BALANCE' && creditAmount > 0) throw new HttpError(400, 'Un pago con saldo a favor no puede generar mas saldo a favor');

  const seen = new Set<number>();
  const feeLines: string[] = [];
  for (const a of allocations) {
    if (!Number.isInteger(a.amount) || a.amount <= 0) throw new HttpError(400, 'Los montos deben ser enteros positivos (pesos sin decimales)');
    if (seen.has(a.feeId)) throw new HttpError(400, 'Cuota repetida en el pago');
    seen.add(a.feeId);
    const fee = await tx.fee.findUnique({ where: { id: a.feeId }, include: { feeType: true } });
    if (!fee || fee.studentId !== student.id) throw new HttpError(400, `La cuota ${a.feeId} no pertenece al estudiante`);
    if (fee.status === 'VOIDED') throw new HttpError(400, `La cuota ${a.feeId} esta anulada`);
    const pending = feeNet(fee) - (await feePaid(tx, fee.id));
    if (a.amount > pending) {
      throw new HttpError(400, `El abono a "${fee.description || fee.feeType.name}" (${formatCOP(a.amount)}) supera el saldo pendiente (${formatCOP(pending)})`);
    }
    feeLines.push(`${fee.description || fee.feeType.name}${fee.installmentNumber ? ` #${fee.installmentNumber}` : ''}: ${formatCOP(a.amount)}`);
  }

  const total = allocations.reduce((s, a) => s + a.amount, 0) + creditAmount;

  if (method === 'BALANCE') {
    const credit = await studentCredit(tx, student.id);
    if (total > credit) throw new HttpError(400, `Saldo a favor insuficiente (disponible ${formatCOP(credit)})`);
  } else {
    if (method !== 'CASH' && !normalizeRef(input.reference)) {
      throw new HttpError(400, 'La referencia / numero de comprobante es obligatoria para pagos que no son en efectivo');
    }
    const dup = await findDuplicateReference(tx, method, input.reference);
    if (dup) {
      throw new HttpError(409, `Esa referencia ya fue usada en el recibo ${dup.receipt?.receiptNumber || '#' + dup.id} por ${formatCOP(dup.amount)}. Un mismo comprobante no puede registrarse dos veces.`);
    }
  }

  // Caja: obligatoria para cobros en ventanilla
  let cashSessionId: number | null = input.cashSessionId ?? null;
  if (input.source === 'CASHIER') {
    const session = await tx.cashSession.findFirst({ where: { userId: actor.id, status: 'OPEN' } });
    if (!session) throw new HttpError(409, 'Debe abrir caja antes de registrar pagos');
    cashSessionId = session.id;
  }

  const paidAt = input.source === 'CASHIER' ? new Date() : input.paidAt || new Date();
  if (paidAt.getTime() > Date.now() + 60_000) throw new HttpError(400, 'La fecha del pago no puede ser futura');

  const payment = await tx.payment.create({
    data: {
      studentId: student.id,
      organizationId: student.organizationId,
      amount: total,
      method,
      bank: input.bank || null,
      reference: input.reference?.trim() || null,
      payerName: input.payerName?.trim() || null,
      payerDocument: input.payerDocument?.trim() || null,
      notes: input.notes?.trim() || null,
      paidAt,
      source: method === 'BALANCE' && input.source === 'CASHIER' ? 'BALANCE' : input.source,
      receivedById: input.receivedById,
      cashSessionId,
      allocations: {
        create: [
          ...allocations.map(a => ({ feeId: a.feeId, amount: a.amount })),
          ...(creditAmount > 0 ? [{ feeId: null, amount: creditAmount }] : []),
        ],
      },
    },
  });

  for (const a of allocations) await recalcFeeStatus(tx, a.feeId);
  const creditAfter = await syncCreditCache(tx, student.id);

  const studentName = `${student.name} ${student.lastName || ''}`.trim();
  const concept = [
    ...feeLines,
    ...(creditAmount > 0 ? [`Saldo a favor: ${formatCOP(creditAmount)}`] : []),
  ].join('; ');

  const receipt = await tx.receipt.create({
    data: {
      receiptNumber: await nextNumber(tx, 'REC', student.organization.code, paidAt.getFullYear()),
      verificationCode: verificationCode(),
      paymentId: payment.id,
      studentId: student.id,
      organizationId: student.organizationId,
      concept: method === 'BALANCE' ? `Aplicacion de saldo a favor — ${concept}` : concept,
      amount: total,
      date: paidAt,
      notes: input.notes?.trim() || null,
      issuedById: actor.id,
    },
  });

  // Espejo contable: solo el dinero nuevo es ingreso (aplicar saldo a favor no lo es)
  if (method !== 'BALANCE') {
    await tx.transaction.create({
      data: {
        type: 'INCOME',
        description: `Recibo ${receipt.receiptNumber} — ${studentName}`,
        amount: total,
        date: paidAt,
        category: allocations.length ? 'Pagos de estudiantes' : 'Saldo a favor',
        paymentMethod: method,
        bank: input.bank || null,
        reference: input.reference?.trim() || null,
        personName: input.payerName?.trim() || studentName,
        organizationId: student.organizationId,
        paymentId: payment.id,
        cashSessionId,
        createdById: actor.id,
      },
    });
  }

  if (input.attachmentIds?.length) {
    await tx.attachment.updateMany({
      where: { id: { in: input.attachmentIds }, entityType: 'PAYMENT', entityId: 0, uploadedById: actor.id },
      data: { entityId: payment.id },
    });
  }

  await audit(tx, actor, {
    action: 'CREATE',
    entityType: 'PAYMENT',
    entityId: payment.id,
    summary: `Pago ${receipt.receiptNumber} de ${studentName} por ${formatCOP(total)} (${METHOD_LABEL[method]}${input.source !== 'CASHIER' ? `, ${input.source}` : ''})`,
    after: { payment, allocations, creditAmount, receiptNumber: receipt.receiptNumber, creditAfter },
  });

  return { payment, receipt };
}

// ---------------------------------------------------------------------------
// Anulaciones (se ejecutan solo desde una solicitud aprobada)
// ---------------------------------------------------------------------------

export async function voidPayment(tx: Tx, actor: Actor, paymentId: number, reason: string) {
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    include: { allocations: true, receipt: true, transaction: true },
  });
  if (!payment) throw new HttpError(404, 'Pago no encontrado');
  if (payment.status === 'VOIDED') throw new HttpError(409, 'El pago ya esta anulado');

  // Si el pago generó saldo a favor que ya se consumió, no se puede anular sin antes
  // anular el pago que usó ese saldo (si no, el saldo quedaría negativo).
  const creditPart = payment.allocations.filter(a => a.feeId === null).reduce((s, a) => s + a.amount, 0);
  if (creditPart > 0) {
    const credit = await studentCredit(tx, payment.studentId);
    if (credit - creditPart < 0) {
      throw new HttpError(409, `Este pago genero ${formatCOP(creditPart)} de saldo a favor que ya fue utilizado. Anule primero el pago hecho con saldo a favor.`);
    }
  }

  const now = new Date();
  await tx.payment.update({
    where: { id: payment.id },
    data: { status: 'VOIDED', voidedAt: now, voidedById: actor.id, voidReason: reason },
  });
  if (payment.receipt) {
    await tx.receipt.update({ where: { id: payment.receipt.id }, data: { status: 'VOIDED', voidedAt: now, voidReason: reason } });
  }
  if (payment.transaction) {
    await tx.transaction.update({
      where: { id: payment.transaction.id },
      data: { status: 'voided', voidedAt: now, voidedById: actor.id, voidReason: reason },
    });
  }
  for (const a of payment.allocations) if (a.feeId) await recalcFeeStatus(tx, a.feeId);
  await syncCreditCache(tx, payment.studentId);

  await audit(tx, actor, {
    action: 'VOID',
    entityType: 'PAYMENT',
    entityId: payment.id,
    summary: `Anulado recibo ${payment.receipt?.receiptNumber || '#' + payment.id} por ${formatCOP(payment.amount)}. Motivo: ${reason}`,
    before: { status: payment.status },
    after: { status: 'VOIDED', reason },
  });
}

export async function voidFee(tx: Tx, actor: Actor, feeId: number, reason: string) {
  const fee = await tx.fee.findUnique({ where: { id: feeId }, include: { feeType: true } });
  if (!fee) throw new HttpError(404, 'Cuota no encontrada');
  if (fee.status === 'VOIDED') throw new HttpError(409, 'La cuota ya esta anulada');
  const paid = await feePaid(tx, feeId);
  if (paid > 0) throw new HttpError(409, `La cuota tiene pagos activos por ${formatCOP(paid)}. Anule primero esos pagos.`);
  await tx.fee.update({ where: { id: feeId }, data: { status: 'VOIDED', voidedAt: new Date(), voidedById: actor.id, voidReason: reason } });
  await audit(tx, actor, {
    action: 'VOID',
    entityType: 'FEE',
    entityId: feeId,
    summary: `Anulada cuota "${fee.description || fee.feeType.name}" de ${formatCOP(fee.amount)}. Motivo: ${reason}`,
    before: fee,
    after: { status: 'VOIDED', reason },
  });
}

export async function editFee(
  tx: Tx,
  actor: Actor,
  feeId: number,
  changes: { amount?: number; dueDate?: string; description?: string | null; feeTypeId?: number; discount?: number; discountReason?: string | null },
) {
  const fee = await tx.fee.findUnique({ where: { id: feeId } });
  if (!fee) throw new HttpError(404, 'Cuota no encontrada');
  if (fee.status === 'VOIDED') throw new HttpError(409, 'La cuota esta anulada');
  const data: Prisma.FeeUpdateInput = {};
  if (changes.amount !== undefined) data.amount = Math.round(changes.amount);
  if (changes.discount !== undefined) data.discount = Math.round(changes.discount);
  if (changes.discountReason !== undefined) data.discountReason = changes.discountReason;
  if (changes.dueDate !== undefined) data.dueDate = new Date(changes.dueDate);
  if (changes.description !== undefined) data.description = changes.description;
  if (changes.feeTypeId !== undefined) data.feeType = { connect: { id: changes.feeTypeId } };

  const newAmount = changes.amount ?? fee.amount;
  const newDiscount = changes.discount ?? fee.discount;
  if (newAmount < 0 || newDiscount < 0) throw new HttpError(400, 'Valores negativos no permitidos');
  if (newDiscount > newAmount) throw new HttpError(400, 'El descuento no puede superar el valor de la cuota');
  const paid = await feePaid(tx, feeId);
  if (newAmount - newDiscount < paid) {
    throw new HttpError(409, `El nuevo valor neto (${formatCOP(newAmount - newDiscount)}) es menor a lo ya pagado (${formatCOP(paid)})`);
  }

  const updated = await tx.fee.update({ where: { id: feeId }, data });
  await recalcFeeStatus(tx, feeId);
  await audit(tx, actor, {
    action: 'UPDATE',
    entityType: 'FEE',
    entityId: feeId,
    summary: `Cuota #${feeId} modificada: ${Object.keys(changes).join(', ')}`,
    before: { amount: fee.amount, discount: fee.discount, dueDate: fee.dueDate, description: fee.description, feeTypeId: fee.feeTypeId },
    after: { amount: updated.amount, discount: updated.discount, dueDate: updated.dueDate, description: updated.description, feeTypeId: updated.feeTypeId },
  });
  return updated;
}

export async function voidTransaction(tx: Tx, actor: Actor, transactionId: number, reason: string) {
  const t = await tx.transaction.findUnique({ where: { id: transactionId } });
  if (!t) throw new HttpError(404, 'Transaccion no encontrada');
  if (t.status === 'voided') throw new HttpError(409, 'La transaccion ya esta anulada');
  if (t.paymentId) throw new HttpError(409, 'Esta transaccion corresponde a un pago de estudiante: anule el pago (recibo), no la transaccion');
  await tx.transaction.update({
    where: { id: transactionId },
    data: { status: 'voided', voidedAt: new Date(), voidedById: actor.id, voidReason: reason },
  });
  await audit(tx, actor, {
    action: 'VOID',
    entityType: 'TRANSACTION',
    entityId: transactionId,
    summary: `Anulado ${t.type === 'INCOME' ? 'ingreso' : 'egreso'} "${t.description}" por ${formatCOP(t.amount)}. Motivo: ${reason}`,
    before: t,
    after: { status: 'voided', reason },
  });
}

// ---------------------------------------------------------------------------
// Estado de cuenta
// ---------------------------------------------------------------------------

export async function studentStatement(studentId: number, asOf = new Date()) {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { class: true, section: true, organization: true, sede: true },
  });
  if (!student) throw new HttpError(404, 'Estudiante no encontrado');

  const fees = await prisma.fee.findMany({
    where: { studentId },
    include: { feeType: true, allocations: { include: { payment: { select: { status: true } } } } },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
  });
  const payments = await prisma.payment.findMany({
    where: { studentId },
    include: {
      receipt: { select: { receiptNumber: true, verificationCode: true, status: true } },
      receivedBy: { select: { id: true, name: true } },
      allocations: { include: { fee: { include: { feeType: true } } } },
    },
    orderBy: { paidAt: 'asc' },
  });

  const decorated = fees.map(decorateFee);
  const active = decorated.filter(f => f.storedStatus !== 'VOIDED');
  const today = startOfDay(asOf);
  const totals = {
    charged: active.reduce((s, f) => s + f.netAmount, 0),
    discounts: active.reduce((s, f) => s + (f.discount || 0), 0),
    paid: active.reduce((s, f) => s + f.totalPaid, 0),
    balance: active.reduce((s, f) => s + f.balance, 0),
    /** Lo que ya debería estar pagado (vencido a la fecha) */
    dueToDate: active.filter(f => f.dueDate < today).reduce((s, f) => s + f.balance, 0),
    notYetDue: active.filter(f => f.dueDate >= today).reduce((s, f) => s + f.balance, 0),
    credit: await studentCredit(prisma as unknown as Tx, studentId),
  };

  return {
    student,
    asOf,
    fees: decorated,
    payments: payments.map(p => ({ ...p, receivedByName: p.receivedBy.name })),
    totals,
  };
}
