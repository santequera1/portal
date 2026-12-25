import { Response } from 'express';
import prisma from '../config/database';
import { can } from '../config/permissions';
import { AuthRequest } from '../types';
import { HttpError, sendError, toInt } from '../utils/httpError';
import { actorOf } from '../middleware/auth';
import { withTx, registerPayment, findDuplicateReference, PaymentMethod } from '../services/finance.service';
import { createApprovalRequest } from '../services/approval.service';
import { audit } from '../services/audit.service';

const paymentInclude = {
  receipt: true,
  student: {
    select: {
      id: true, name: true, lastName: true, admissionNo: true, numeroIdentificacion: true, tipoIdentificacion: true,
      phone: true, address: true, acudienteNombre: true, class: true, section: true, organization: true, sede: true,
    },
  },
  receivedBy: { select: { id: true, name: true } },
  allocations: { include: { fee: { include: { feeType: true } } } },
} as const;

/** POST /payments — cobro en caja (requiere caja abierta) */
export async function createPayment(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const b = req.body;
    // Compatibilidad: { feeId, amount } del cliente anterior
    if (!b.allocations && b.feeId) b.allocations = [{ feeId: b.feeId, amount: b.amount }];
    const { payment, receipt } = await withTx(tx =>
      registerPayment(tx, actor, {
        studentId: toInt(b.studentId, 'studentId'),
        allocations: (b.allocations || []).map((a: any) => ({ feeId: toInt(a.feeId, 'feeId'), amount: Math.round(Number(a.amount)) })),
        creditAmount: Math.round(Number(b.creditAmount || 0)),
        method: (b.method || 'CASH') as PaymentMethod,
        bank: b.bank,
        reference: b.reference,
        payerName: b.payerName,
        payerDocument: b.payerDocument,
        notes: b.notes,
        source: 'CASHIER',
        receivedById: actor.id,
        attachmentIds: Array.isArray(b.attachmentIds) ? b.attachmentIds.map((x: any) => toInt(x)) : undefined,
      }),
    );
    const full = await prisma.payment.findUnique({ where: { id: payment.id }, include: paymentInclude });
    res.status(201).json({ ...full, receipt });
  } catch (error) {
    sendError(res, error, 'Error al registrar pago');
  }
}

/** GET /payments */
export async function listPayments(req: AuthRequest, res: Response) {
  try {
    const { studentId, receivedById, status, method, source, from, to, organizationId, cashSessionId, search, page = '1', limit = '50' } = req.query;
    const where: any = {};
    if (studentId) where.studentId = toInt(studentId, 'studentId');
    if (receivedById) where.receivedById = toInt(receivedById, 'receivedById');
    if (cashSessionId) where.cashSessionId = toInt(cashSessionId, 'cashSessionId');
    if (organizationId) where.organizationId = toInt(organizationId, 'organizationId');
    if (status) where.status = String(status);
    if (method) where.method = String(method);
    if (source) where.source = String(source);
    if (from || to) {
      where.paidAt = {};
      if (from) where.paidAt.gte = new Date(`${from}T00:00:00`);
      if (to) where.paidAt.lte = new Date(`${to}T23:59:59.999`);
    }
    if (search) {
      const q = String(search);
      where.OR = [
        { reference: { contains: q } },
        { payerName: { contains: q } },
        { receipt: { receiptNumber: { contains: q } } },
        { student: { OR: [{ name: { contains: q } }, { lastName: { contains: q } }, { numeroIdentificacion: { contains: q } }, { admissionNo: { contains: q } }] } },
      ];
    }
    // El cajero solo ve sus propios cobros, salvo que consulte un estudiante concreto
    if (!can(req.user!.role, 'FIN_VIEW') && !studentId) where.receivedById = req.user!.id;

    const pageNum = toInt(page, 'page');
    const limitNum = Math.min(200, toInt(limit, 'limit'));
    const [payments, total, sum] = await Promise.all([
      prisma.payment.findMany({ where, include: paymentInclude, orderBy: { paidAt: 'desc' }, skip: (pageNum - 1) * limitNum, take: limitNum }),
      prisma.payment.count({ where }),
      prisma.payment.aggregate({ where: { ...where, status: 'ACTIVE', method: { not: 'BALANCE' } }, _sum: { amount: true } }),
    ]);
    res.json({ payments, total, totalAmount: sum._sum.amount || 0, page: pageNum, totalPages: Math.ceil(total / limitNum) });
  } catch (error) {
    sendError(res, error, 'Error al obtener pagos');
  }
}

export async function getPayment(req: AuthRequest, res: Response) {
  try {
    const payment = await prisma.payment.findUnique({ where: { id: toInt(req.params.id) }, include: paymentInclude });
    if (!payment) throw new HttpError(404, 'Pago no encontrado');
    const attachments = await prisma.attachment.findMany({ where: { entityType: 'PAYMENT', entityId: payment.id } });
    res.json({ ...payment, attachments });
  } catch (error) {
    sendError(res, error, 'Error al obtener pago');
  }
}

/** POST /payments/:id/void-request — solicitar anulación (nunca se borra) */
export async function requestVoidPayment(req: AuthRequest, res: Response) {
  try {
    const request = await createApprovalRequest(actorOf(req), 'VOID_PAYMENT', { paymentId: toInt(req.params.id) }, req.body.reason);
    res.status(202).json({ message: 'Solicitud de anulacion enviada para aprobacion', request });
  } catch (error) {
    sendError(res, error, 'Error al solicitar anulacion');
  }
}

/** GET /payments/check-reference?method=TRANSFER&reference=123 — alerta temprana de comprobante repetido */
export async function checkReference(req: AuthRequest, res: Response) {
  try {
    const dup = await findDuplicateReference(prisma, String(req.query.method || ''), String(req.query.reference || ''));
    res.json({ duplicate: dup });
  } catch (error) {
    sendError(res, error, 'Error al verificar referencia');
  }
}

/** POST /payments/:id/print — registra cada impresión/reimpresión del recibo */
export async function registerPrint(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const id = toInt(req.params.id);
    const receipt = await withTx(async tx => {
      const r = await tx.receipt.findUnique({ where: { paymentId: id } });
      if (!r) throw new HttpError(404, 'Recibo no encontrado');
      const u = await tx.receipt.update({ where: { id: r.id }, data: { printCount: { increment: 1 } } });
      await audit(tx, actor, {
        action: 'PRINT', entityType: 'RECEIPT', entityId: r.id,
        summary: `${u.printCount > 1 ? `Reimpresion #${u.printCount - 1}` : 'Impresion'} del recibo ${r.receiptNumber}${r.status === 'VOIDED' ? ' (ANULADO)' : ''}`,
      });
      return u;
    });
    res.json(receipt);
  } catch (error) {
    sendError(res, error, 'Error al registrar impresion');
  }
}
