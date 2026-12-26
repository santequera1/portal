import prisma from '../config/database';
import { can } from '../config/permissions';
import { HttpError, formatCOP } from '../utils/httpError';
import { audit, Actor } from './audit.service';
import {
  Tx, withTx, voidPayment, voidFee, editFee, voidTransaction, registerPayment, feeNet, feePaid,
  PAYMENT_METHODS, PaymentMethod, findDuplicateReference,
} from './finance.service';
import { describeVoidEnrollment, voidEnrollment } from './enrollment.service';

export const APPROVAL_TYPES = ['VOID_PAYMENT', 'VOID_FEE', 'EDIT_FEE', 'DISCOUNT_FEE', 'HISTORICAL_PAYMENT', 'VOID_TRANSACTION', 'VOID_ENROLLMENT'] as const;
export type ApprovalType = (typeof APPROVAL_TYPES)[number];

export const APPROVAL_LABEL: Record<ApprovalType, string> = {
  VOID_PAYMENT: 'Anular pago / recibo',
  VOID_FEE: 'Anular cuota',
  EDIT_FEE: 'Modificar cuota',
  DISCOUNT_FEE: 'Aplicar descuento',
  HISTORICAL_PAYMENT: 'Registrar pago historico',
  VOID_TRANSACTION: 'Anular ingreso/egreso',
  VOID_ENROLLMENT: 'Anular matricula',
};

export interface HistoricalPaymentPayload {
  studentId: number;
  allocations: Array<{ feeId: number; amount: number }>;
  creditAmount?: number;
  method: PaymentMethod;
  bank?: string | null;
  reference?: string | null;
  payerName?: string | null;
  payerDocument?: string | null;
  paidAt: string;
  receivedByName?: string | null;
  notes?: string | null;
  claimId?: number | null;
}

async function allowSelfApproval(): Promise<boolean> {
  const cfg = await prisma.schoolConfig.findUnique({ where: { key: 'finance.allowSelfApproval' } });
  return cfg?.value === 'true';
}

/** Valida y describe la solicitud antes de crearla (evita solicitudes basura) */
async function describe(type: ApprovalType, payload: any): Promise<{ entityType: string; entityId: number | null; summary: string }> {
  switch (type) {
    case 'VOID_PAYMENT': {
      const p = await prisma.payment.findUnique({ where: { id: Number(payload.paymentId) }, include: { receipt: true, student: true } });
      if (!p) throw new HttpError(404, 'Pago no encontrado');
      if (p.status === 'VOIDED') throw new HttpError(409, 'El pago ya esta anulado');
      return { entityType: 'PAYMENT', entityId: p.id, summary: `Anular recibo ${p.receipt?.receiptNumber || '#' + p.id} de ${p.student.name} ${p.student.lastName || ''} por ${formatCOP(p.amount)}` };
    }
    case 'VOID_FEE': {
      const f = await prisma.fee.findUnique({ where: { id: Number(payload.feeId) }, include: { feeType: true, student: true } });
      if (!f) throw new HttpError(404, 'Cuota no encontrada');
      if (f.status === 'VOIDED') throw new HttpError(409, 'La cuota ya esta anulada');
      const paid = await feePaid(prisma as unknown as Tx, f.id);
      if (paid > 0) throw new HttpError(409, `La cuota tiene pagos por ${formatCOP(paid)}; primero solicite anular esos pagos`);
      return { entityType: 'FEE', entityId: f.id, summary: `Anular cuota "${f.description || f.feeType.name}" (${formatCOP(f.amount)}) de ${f.student.name} ${f.student.lastName || ''}` };
    }
    case 'EDIT_FEE': {
      const f = await prisma.fee.findUnique({ where: { id: Number(payload.feeId) }, include: { feeType: true, student: true } });
      if (!f) throw new HttpError(404, 'Cuota no encontrada');
      const c = payload.changes || {};
      const parts: string[] = [];
      if (c.amount !== undefined) parts.push(`valor ${formatCOP(f.amount)} → ${formatCOP(c.amount)}`);
      if (c.dueDate !== undefined) parts.push(`vence ${f.dueDate.toISOString().slice(0, 10)} → ${String(c.dueDate).slice(0, 10)}`);
      if (c.description !== undefined) parts.push(`descripcion → "${c.description}"`);
      if (c.feeTypeId !== undefined) parts.push('tipo de cuota');
      if (!parts.length) throw new HttpError(400, 'No hay cambios');
      return { entityType: 'FEE', entityId: f.id, summary: `Modificar cuota "${f.description || f.feeType.name}" de ${f.student.name}: ${parts.join(', ')}` };
    }
    case 'DISCOUNT_FEE': {
      const f = await prisma.fee.findUnique({ where: { id: Number(payload.feeId) }, include: { feeType: true, student: true } });
      if (!f) throw new HttpError(404, 'Cuota no encontrada');
      const d = Math.round(Number(payload.discount));
      if (!(d >= 0) || d > f.amount) throw new HttpError(400, 'Descuento invalido');
      return { entityType: 'FEE', entityId: f.id, summary: `Descuento de ${formatCOP(d)} en "${f.description || f.feeType.name}" (${formatCOP(f.amount)}) de ${f.student.name} ${f.student.lastName || ''}` };
    }
    case 'VOID_TRANSACTION': {
      const t = await prisma.transaction.findUnique({ where: { id: Number(payload.transactionId) } });
      if (!t) throw new HttpError(404, 'Transaccion no encontrada');
      if (t.status === 'voided') throw new HttpError(409, 'Ya esta anulada');
      if (t.paymentId) throw new HttpError(409, 'Corresponde a un pago de estudiante: solicite anular el recibo');
      return { entityType: 'TRANSACTION', entityId: t.id, summary: `Anular ${t.type === 'INCOME' ? 'ingreso' : 'egreso'} "${t.description}" por ${formatCOP(t.amount)}` };
    }
    case 'VOID_ENROLLMENT':
      return describeVoidEnrollment(Number(payload.enrollmentId));
    case 'HISTORICAL_PAYMENT': {
      const p = payload as HistoricalPaymentPayload;
      const s = await prisma.student.findUnique({ where: { id: Number(p.studentId) } });
      if (!s) throw new HttpError(404, 'Estudiante no encontrado');
      if (!PAYMENT_METHODS.includes(p.method) || p.method === 'BALANCE') throw new HttpError(400, 'Medio de pago invalido');
      if (!p.paidAt || isNaN(new Date(p.paidAt).getTime())) throw new HttpError(400, 'Fecha del pago requerida');
      const allocs = (p.allocations || []).filter(a => a.amount > 0);
      const total = allocs.reduce((sum, a) => sum + Math.round(a.amount), 0) + Math.round(p.creditAmount || 0);
      if (total <= 0) throw new HttpError(400, 'Monto invalido');
      for (const a of allocs) {
        const f = await prisma.fee.findUnique({ where: { id: a.feeId } });
        if (!f || f.studentId !== s.id || f.status === 'VOIDED') throw new HttpError(400, `Cuota ${a.feeId} invalida`);
        const pending = feeNet(f) - (await feePaid(prisma as unknown as Tx, f.id));
        if (a.amount > pending) throw new HttpError(400, `El abono a la cuota ${a.feeId} supera su saldo (${formatCOP(pending)})`);
      }
      const dup = await findDuplicateReference(prisma, p.method, p.reference);
      if (dup) throw new HttpError(409, `La referencia ya existe en el recibo ${dup.receipt?.receiptNumber || dup.id}`);
      return {
        entityType: 'STUDENT',
        entityId: s.id,
        summary: `Pago historico de ${s.name} ${s.lastName || ''} por ${formatCOP(total)} del ${p.paidAt.slice(0, 10)}${p.receivedByName ? ` (recibido por ${p.receivedByName})` : ''}`,
      };
    }
  }
}

export async function createApprovalRequest(actor: Actor, type: ApprovalType, payload: any, reason: string, attachmentIds: number[] = []) {
  if (!APPROVAL_TYPES.includes(type)) throw new HttpError(400, 'Tipo de solicitud invalido');
  if (!reason || reason.trim().length < 10) throw new HttpError(400, 'Explique el motivo (minimo 10 caracteres)');
  const info = await describe(type, payload);

  return withTx(async tx => {
    // Un mismo registro no puede tener dos solicitudes iguales pendientes
    // (los pagos históricos sí pueden ser varios por estudiante)
    if (type !== 'HISTORICAL_PAYMENT') {
      const existing = await tx.approvalRequest.findFirst({
        where: { type, entityType: info.entityType, entityId: info.entityId, status: 'PENDING' },
      });
      if (existing) throw new HttpError(409, `Ya existe una solicitud pendiente (#${existing.id}) para este registro`);
    }

    const req = await tx.approvalRequest.create({
      data: {
        type,
        entityType: info.entityType,
        entityId: info.entityId,
        payload: JSON.stringify(payload),
        summary: info.summary,
        reason: reason.trim(),
        requestedById: actor.id,
      },
    });
    if (attachmentIds.length) {
      await tx.attachment.updateMany({
        where: { id: { in: attachmentIds }, entityType: 'APPROVAL', entityId: 0, uploadedById: actor.id },
        data: { entityId: req.id },
      });
    }
    await audit(tx, actor, {
      action: 'REQUEST',
      entityType: 'APPROVAL',
      entityId: req.id,
      summary: `Solicitud #${req.id} (${APPROVAL_LABEL[type]}): ${info.summary}. Motivo: ${reason.trim()}`,
      after: { type, payload },
    });
    return req;
  });
}

async function execute(tx: Tx, actor: Actor, req: { id: number; type: string; payload: string; reason: string; requestedById: number }) {
  const payload = JSON.parse(req.payload);
  const reason = `${req.reason} (solicitud #${req.id})`;
  switch (req.type as ApprovalType) {
    case 'VOID_PAYMENT':
      return voidPayment(tx, actor, Number(payload.paymentId), reason);
    case 'VOID_FEE':
      return voidFee(tx, actor, Number(payload.feeId), reason);
    case 'EDIT_FEE':
      return editFee(tx, actor, Number(payload.feeId), payload.changes || {});
    case 'DISCOUNT_FEE':
      return editFee(tx, actor, Number(payload.feeId), { discount: Math.round(Number(payload.discount)), discountReason: payload.discountReason || req.reason });
    case 'VOID_TRANSACTION':
      return voidTransaction(tx, actor, Number(payload.transactionId), reason);
    case 'VOID_ENROLLMENT':
      return voidEnrollment(tx, actor, Number(payload.enrollmentId), reason);
    case 'HISTORICAL_PAYMENT': {
      const p = payload as HistoricalPaymentPayload;
      const notes = [
        p.notes,
        p.receivedByName ? `Recibido originalmente por: ${p.receivedByName}` : null,
        `Registrado por solicitud #${req.id}`,
      ].filter(Boolean).join(' | ');
      const result = await registerPayment(tx, actor, {
        studentId: Number(p.studentId),
        allocations: (p.allocations || []).map(a => ({ feeId: Number(a.feeId), amount: Math.round(a.amount) })),
        creditAmount: Math.round(p.creditAmount || 0),
        method: p.method,
        bank: p.bank,
        reference: p.reference,
        payerName: p.payerName,
        payerDocument: p.payerDocument,
        notes,
        paidAt: new Date(p.paidAt),
        source: 'HISTORICAL',
        receivedById: req.requestedById,
      });
      // Los soportes adjuntos a la solicitud pasan también al pago
      const atts = await tx.attachment.findMany({ where: { entityType: 'APPROVAL', entityId: req.id } });
      for (const a of atts) {
        const { id: _id, createdAt: _c, ...rest } = a;
        await tx.attachment.create({ data: { ...rest, entityType: 'PAYMENT', entityId: result.payment.id } });
      }
      if (p.claimId) {
        await tx.paymentClaim.update({
          where: { id: Number(p.claimId) },
          data: { status: 'VALIDATED', resolvedById: actor.id, resolvedAt: new Date(), resolution: `Pago registrado: recibo ${result.receipt.receiptNumber}` },
        });
      }
      return result;
    }
  }
}

export async function reviewApprovalRequest(actor: Actor, id: number, decision: 'APPROVE' | 'REJECT', notes?: string) {
  if (!can(actor.role, 'FIN_APPROVE')) throw new HttpError(403, 'No tiene permisos para aprobar solicitudes');
  const req = await prisma.approvalRequest.findUnique({ where: { id } });
  if (!req) throw new HttpError(404, 'Solicitud no encontrada');
  if (req.status !== 'PENDING') throw new HttpError(409, `La solicitud ya fue ${req.status.toLowerCase()}`);
  if (req.requestedById === actor.id && decision === 'APPROVE' && !(await allowSelfApproval())) {
    throw new HttpError(403, 'No puede aprobar su propia solicitud. Debe aprobarla otro administrador.');
  }
  if (decision === 'REJECT' && (!notes || notes.trim().length < 5)) {
    throw new HttpError(400, 'Indique el motivo del rechazo');
  }

  return withTx(async tx => {
    // Re-lectura dentro de la transacción para evitar doble aprobación concurrente
    const fresh = await tx.approvalRequest.findUniqueOrThrow({ where: { id } });
    if (fresh.status !== 'PENDING') throw new HttpError(409, 'La solicitud ya fue procesada');

    let result: unknown = null;
    if (decision === 'APPROVE') {
      result = await execute(tx, actor, fresh);
    }
    const updated = await tx.approvalRequest.update({
      where: { id },
      data: {
        status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        reviewedById: actor.id,
        reviewedAt: new Date(),
        reviewNotes: notes?.trim() || null,
      },
    });
    await audit(tx, actor, {
      action: decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
      entityType: 'APPROVAL',
      entityId: id,
      summary: `${decision === 'APPROVE' ? 'Aprobada' : 'Rechazada'} solicitud #${id}: ${fresh.summary}${notes ? `. Nota: ${notes}` : ''}${fresh.requestedById === actor.id ? ' [AUTO-APROBADA]' : ''}`,
    });
    return { request: updated, result };
  });
}

export async function cancelApprovalRequest(actor: Actor, id: number) {
  return withTx(async tx => {
    const req = await tx.approvalRequest.findUnique({ where: { id } });
    if (!req) throw new HttpError(404, 'Solicitud no encontrada');
    if (req.requestedById !== actor.id) throw new HttpError(403, 'Solo quien hizo la solicitud puede cancelarla');
    if (req.status !== 'PENDING') throw new HttpError(409, 'La solicitud ya fue procesada');
    const updated = await tx.approvalRequest.update({ where: { id }, data: { status: 'CANCELLED', reviewedAt: new Date() } });
    await audit(tx, actor, { action: 'CANCEL', entityType: 'APPROVAL', entityId: id, summary: `Cancelada solicitud #${id}: ${req.summary}` });
    return updated;
  });
}
