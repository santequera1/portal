import { Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { HttpError, sendError, toInt, toPesos, formatCOP } from '../utils/httpError';
import { actorOf } from '../middleware/auth';
import { audit } from '../services/audit.service';
import { withTx } from '../services/finance.service';
import { createApprovalRequest } from '../services/approval.service';

export async function getTransactions(req: AuthRequest, res: Response) {
  try {
    const { type, from, to, page = '1', limit = '20', category, organizationId, includeVoided } = req.query;
    const pageNum = toInt(page, 'page');
    const limitNum = Math.min(500, toInt(limit, 'limit'));

    const where: any = {};
    if (includeVoided !== 'true') where.status = 'completed';
    if (organizationId) where.organizationId = toInt(organizationId, 'organizationId');
    if (type) where.type = String(type);
    if (category) where.category = String(category);
    if (from || to) {
      where.date = {};
      if (from) where.date.gte = new Date(`${from}T00:00:00`);
      if (to) where.date.lte = new Date(`${to}T23:59:59.999`);
    }

    const [transactions, total] = await Promise.all([
      prisma.transaction.findMany({
        where,
        include: { payment: { select: { id: true, receipt: { select: { id: true, receiptNumber: true } } } } },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
        orderBy: { date: 'desc' },
      }),
      prisma.transaction.count({ where }),
    ]);
    res.json({ transactions, total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) });
  } catch (error) {
    sendError(res, error, 'Error al obtener transacciones');
  }
}

/**
 * Otros ingresos y egresos. Los pagos de estudiantes NO pasan por aquí:
 * deben registrarse en Caja para que queden aplicados a sus cuotas y con recibo.
 */
export async function createTransaction(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const { type, description, amount, date, category, notes, reference, personName, personType, paymentMethod, bank, organizationId } = req.body;

    if (type === 'INCOME' && personType === 'STUDENT') {
      throw new HttpError(400, 'Los pagos de estudiantes se registran en Caja (quedan aplicados a sus cuotas y generan recibo).');
    }
    const value = toPesos(amount);
    if (value <= 0) throw new HttpError(400, 'El monto debe ser mayor a cero');

    const txDate = date ? new Date(date) : new Date();
    if (txDate.getTime() > Date.now() + 86400000) throw new HttpError(400, 'La fecha no puede ser futura');

    const created = await withTx(async tx => {
      // Un egreso en efectivo sale de la caja abierta del usuario (afecta el arqueo)
      let cashSessionId: number | null = null;
      if (type === 'EXPENSE' && (paymentMethod || 'CASH') === 'CASH') {
        const open = await tx.cashSession.findFirst({ where: { userId: actor.id, status: 'OPEN' } });
        cashSessionId = open?.id ?? null;
      }
      const t = await tx.transaction.create({
        data: {
          type,
          description,
          amount: value,
          date: txDate,
          category,
          paymentMethod: paymentMethod || null,
          bank: bank || null,
          reference: reference || null,
          personName: personName || null,
          notes: notes || null,
          organizationId: organizationId ? Number(organizationId) : null,
          cashSessionId,
          createdById: actor.id,
        },
      });
      await audit(tx, actor, {
        action: 'CREATE', entityType: 'TRANSACTION', entityId: t.id,
        summary: `${type === 'INCOME' ? 'Ingreso' : 'Egreso'} "${description}" por ${formatCOP(value)}${cashSessionId ? ` (caja #${cashSessionId})` : ''}`,
        after: t,
      });
      return t;
    });
    res.status(201).json(created);
  } catch (error) {
    sendError(res, error, 'Error al crear transaccion');
  }
}

/** POST /transactions/:id/void-request */
export async function requestVoidTransaction(req: AuthRequest, res: Response) {
  try {
    const request = await createApprovalRequest(actorOf(req), 'VOID_TRANSACTION', { transactionId: toInt(req.params.id) }, req.body.reason);
    res.status(202).json({ message: 'Solicitud de anulacion enviada para aprobacion', request });
  } catch (error) {
    sendError(res, error, 'Error al solicitar anulacion');
  }
}
