import { Response } from 'express';
import prisma from '../config/database';
import { can } from '../config/permissions';
import { AuthRequest } from '../types';
import { HttpError, sendError, toInt, toPesos, formatCOP } from '../utils/httpError';
import { audit } from '../services/audit.service';
import { withTx, Tx } from '../services/finance.service';
import { actorOf } from '../middleware/auth';

/** Calcula los totales de una sesión de caja a partir de sus pagos y egresos activos */
async function sessionTotals(tx: Tx, sessionId: number, openingAmount: number) {
  const payments = await tx.payment.findMany({
    where: { cashSessionId: sessionId },
    select: { id: true, amount: true, method: true, status: true },
  });
  const active = payments.filter(p => p.status === 'ACTIVE' && p.method !== 'BALANCE');
  const byMethod: Record<string, number> = {};
  for (const p of active) byMethod[p.method] = (byMethod[p.method] || 0) + p.amount;

  const expenses = await tx.transaction.findMany({
    where: { cashSessionId: sessionId, type: 'EXPENSE', status: 'completed' },
    select: { amount: true, paymentMethod: true },
  });
  const cashExpenses = expenses.filter(e => (e.paymentMethod || 'CASH') === 'CASH').reduce((s, e) => s + e.amount, 0);

  const cashIn = byMethod.CASH || 0;
  return {
    byMethod,
    paymentsCount: active.length,
    voidedCount: payments.filter(p => p.status === 'VOIDED').length,
    totalCollected: active.reduce((s, p) => s + p.amount, 0),
    cashIn,
    cashExpenses,
    expectedCash: openingAmount + cashIn - cashExpenses,
  };
}

export async function getCurrentSession(req: AuthRequest, res: Response) {
  try {
    const session = await prisma.cashSession.findFirst({
      where: { userId: req.user!.id, status: 'OPEN' },
      include: { organization: true },
    });
    if (!session) return res.json({ session: null });
    const totals = await sessionTotals(prisma as unknown as Tx, session.id, session.openingAmount);
    const payments = await prisma.payment.findMany({
      where: { cashSessionId: session.id },
      include: {
        receipt: { select: { id: true, receiptNumber: true, status: true } },
        student: { select: { id: true, name: true, lastName: true, admissionNo: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ session, totals, payments });
  } catch (error) {
    sendError(res, error, 'Error al obtener la caja');
  }
}

export async function openSession(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const openingAmount = toPesos(req.body.openingAmount ?? 0, 'base de caja');
    if (openingAmount < 0) throw new HttpError(400, 'La base no puede ser negativa');
    const organizationId = req.body.organizationId ? toInt(req.body.organizationId, 'organizationId') : null;

    const session = await withTx(async tx => {
      const open = await tx.cashSession.findFirst({ where: { userId: actor.id, status: 'OPEN' } });
      if (open) throw new HttpError(409, `Ya tiene una caja abierta desde ${open.openedAt.toLocaleString('es-CO')}`);
      const s = await tx.cashSession.create({
        data: { userId: actor.id, organizationId, openingAmount, openingNotes: req.body.notes || null },
      });
      await audit(tx, actor, {
        action: 'OPEN', entityType: 'CASH_SESSION', entityId: s.id,
        summary: `Apertura de caja #${s.id} con base ${formatCOP(openingAmount)}`,
        after: s,
      });
      return s;
    });
    res.status(201).json(session);
  } catch (error) {
    sendError(res, error, 'Error al abrir caja');
  }
}

export async function closeSession(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    if (req.body.declaredCash === undefined || req.body.declaredCash === null || req.body.declaredCash === '') {
      throw new HttpError(400, 'Debe declarar el efectivo contado');
    }
    const declaredCash = toPesos(req.body.declaredCash, 'efectivo declarado');
    const denominations = req.body.denominations ? JSON.stringify(req.body.denominations) : null;
    const notes: string | null = req.body.notes?.trim() || null;

    const result = await withTx(async tx => {
      const session = await tx.cashSession.findFirst({ where: { userId: actor.id, status: 'OPEN' } });
      if (!session) throw new HttpError(404, 'No tiene una caja abierta');
      const totals = await sessionTotals(tx, session.id, session.openingAmount);
      const difference = declaredCash - totals.expectedCash;
      if (difference !== 0 && (!notes || notes.length < 10)) {
        throw new HttpError(400, 'El conteo no coincide con el sistema. Revise el conteo o explique la diferencia en las observaciones (minimo 10 caracteres).');
      }
      const closed = await tx.cashSession.update({
        where: { id: session.id },
        data: {
          status: 'CLOSED',
          closedAt: new Date(),
          expectedCash: totals.expectedCash,
          declaredCash,
          difference,
          totalsByMethod: JSON.stringify(totals.byMethod),
          denominations,
          closingNotes: notes,
        },
      });
      await audit(tx, actor, {
        action: 'CLOSE', entityType: 'CASH_SESSION', entityId: session.id,
        summary: `Cierre de caja #${session.id}: esperado ${formatCOP(totals.expectedCash)}, declarado ${formatCOP(declaredCash)}, diferencia ${formatCOP(difference)}`,
        after: { ...totals, declaredCash, difference, notes },
      });
      return { session: closed, totals };
    });
    res.json(result);
  } catch (error) {
    sendError(res, error, 'Error al cerrar caja');
  }
}

export async function listSessions(req: AuthRequest, res: Response) {
  try {
    const { status, userId, from, to, page = '1', limit = '30' } = req.query;
    const where: any = {};
    // Un cajero solo ve sus propias cajas
    if (!can(req.user!.role, 'CASH_REVIEW')) where.userId = req.user!.id;
    else if (userId) where.userId = toInt(userId, 'userId');
    if (status) where.status = String(status);
    if (from || to) {
      where.openedAt = {};
      if (from) where.openedAt.gte = new Date(String(from));
      if (to) where.openedAt.lte = new Date(`${to}T23:59:59`);
    }
    const pageNum = toInt(page, 'page');
    const limitNum = Math.min(100, toInt(limit, 'limit'));
    const [sessions, total] = await Promise.all([
      prisma.cashSession.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, role: true } },
          reviewedBy: { select: { id: true, name: true } },
          organization: { select: { id: true, name: true } },
          _count: { select: { payments: true } },
        },
        orderBy: { openedAt: 'desc' },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.cashSession.count({ where }),
    ]);
    res.json({ sessions, total, page: pageNum, totalPages: Math.ceil(total / limitNum) });
  } catch (error) {
    sendError(res, error, 'Error al listar cajas');
  }
}

/** Reporte de arqueo de una caja (para imprimir) */
export async function getSession(req: AuthRequest, res: Response) {
  try {
    const id = toInt(req.params.id);
    const session = await prisma.cashSession.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, name: true, role: true } },
        reviewedBy: { select: { id: true, name: true } },
        organization: true,
      },
    });
    if (!session) throw new HttpError(404, 'Caja no encontrada');
    if (session.userId !== req.user!.id && !can(req.user!.role, 'CASH_REVIEW')) throw new HttpError(403, 'Sin permisos');

    const [payments, expenses] = await Promise.all([
      prisma.payment.findMany({
        where: { cashSessionId: id },
        include: {
          receipt: { select: { id: true, receiptNumber: true, status: true } },
          student: { select: { id: true, name: true, lastName: true, admissionNo: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.transaction.findMany({ where: { cashSessionId: id, type: 'EXPENSE' }, orderBy: { date: 'asc' } }),
    ]);
    const liveTotals = await sessionTotals(prisma as unknown as Tx, id, session.openingAmount);
    // Pagos anulados DESPUÉS del cierre: el cierre guardó lo que había en ese momento
    const voidedAfterClose = session.closedAt
      ? payments.filter(p => p.status === 'VOIDED' && p.voidedAt && p.voidedAt > session.closedAt!)
      : [];
    res.json({
      session: { ...session, totalsByMethod: session.totalsByMethod ? JSON.parse(session.totalsByMethod) : null, denominations: session.denominations ? JSON.parse(session.denominations) : null },
      payments,
      expenses,
      liveTotals,
      voidedAfterClose,
    });
  } catch (error) {
    sendError(res, error, 'Error al obtener caja');
  }
}

export async function reviewSession(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const id = toInt(req.params.id);
    const notes: string | undefined = req.body.notes?.trim();
    const updated = await withTx(async tx => {
      const s = await tx.cashSession.findUnique({ where: { id } });
      if (!s) throw new HttpError(404, 'Caja no encontrada');
      if (s.status !== 'CLOSED') throw new HttpError(409, 'Solo se revisan cajas cerradas');
      if (s.userId === actor.id) throw new HttpError(403, 'No puede revisar su propia caja');
      if ((s.difference || 0) !== 0 && (!notes || notes.length < 5)) throw new HttpError(400, 'La caja tiene diferencia: deje una observacion de revision');
      const u = await tx.cashSession.update({
        where: { id },
        data: { status: 'REVIEWED', reviewedById: actor.id, reviewedAt: new Date(), reviewNotes: notes || null },
      });
      await audit(tx, actor, {
        action: 'REVIEW', entityType: 'CASH_SESSION', entityId: id,
        summary: `Revisada caja #${id} (diferencia ${formatCOP(s.difference || 0)})${notes ? `: ${notes}` : ''}`,
      });
      return u;
    });
    res.json(updated);
  } catch (error) {
    sendError(res, error, 'Error al revisar caja');
  }
}
