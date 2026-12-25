import { Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { HttpError, sendError, toInt, toPesos, formatCOP } from '../utils/httpError';
import { actorOf } from '../middleware/auth';
import { audit } from '../services/audit.service';
import { withTx, decorateFee, startOfDay, editFee } from '../services/finance.service';
import { createApprovalRequest } from '../services/approval.service';

const feeInclude = {
  student: { select: { id: true, name: true, lastName: true, admissionNo: true, numeroIdentificacion: true, class: true, section: true, organization: true } },
  feeType: true,
  allocations: {
    include: {
      payment: {
        select: {
          id: true, status: true, method: true, paidAt: true, reference: true, amount: true,
          receivedBy: { select: { id: true, name: true } },
          receipt: { select: { id: true, receiptNumber: true, status: true } },
        },
      },
    },
  },
} as const;

/** Construye el filtro de estado: OVERDUE es calculado (no pagada y vencida) */
function statusWhere(status?: string) {
  const today = startOfDay(new Date());
  switch (status) {
    case 'OVERDUE':
      return { status: { in: ['PENDING', 'PARTIAL'] }, dueDate: { lt: today } };
    case 'PENDING':
      return { status: 'PENDING', dueDate: { gte: today } };
    case 'PARTIAL':
      return { status: 'PARTIAL' };
    case 'UNPAID':
      return { status: { in: ['PENDING', 'PARTIAL'] } };
    case 'PAID':
    case 'VOIDED':
      return { status };
    default:
      return { status: { not: 'VOIDED' } };
  }
}

export async function getFees(req: AuthRequest, res: Response) {
  try {
    const { studentId, classId, status, organizationId, search, page = '1', limit = '20' } = req.query;
    const pageNum = toInt(page, 'page');
    const limitNum = Math.min(500, toInt(limit, 'limit'));

    const where: any = { ...statusWhere(status as string | undefined) };
    if (status === 'ALL') delete where.status;
    if (studentId) where.studentId = toInt(studentId, 'studentId');
    const studentWhere: any = {};
    if (classId) studentWhere.classId = toInt(classId, 'classId');
    if (organizationId) studentWhere.organizationId = toInt(organizationId, 'organizationId');
    if (search) {
      const q = String(search);
      studentWhere.OR = [
        { name: { contains: q } },
        { lastName: { contains: q } },
        { admissionNo: { contains: q } },
        { numeroIdentificacion: { contains: q } },
      ];
    }
    if (Object.keys(studentWhere).length) where.student = studentWhere;

    const [fees, total] = await Promise.all([
      prisma.fee.findMany({ where, include: feeInclude, skip: (pageNum - 1) * limitNum, take: limitNum, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] }),
      prisma.fee.count({ where }),
    ]);

    // Compatibilidad: "payments" = pagos activos aplicados a la cuota
    const out = fees.map(f => {
      const d = decorateFee(f);
      return {
        ...d,
        payments: f.allocations
          .filter(a => a.payment.status === 'ACTIVE')
          .map(a => ({ ...a.payment, amount: a.amount, totalPaymentAmount: a.payment.amount, date: a.payment.paidAt, receipt: a.payment.receipt })),
      };
    });
    res.json({ fees: out, total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) });
  } catch (error) {
    sendError(res, error, 'Error al obtener cuotas');
  }
}

export async function createFee(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const { studentId, feeTypeId, amount, dueDate, description, studentPaymentPlanId, installmentNumber } = req.body;
    const fee = await withTx(async tx => {
      const f = await tx.fee.create({
        data: {
          studentId,
          feeTypeId,
          amount: toPesos(amount),
          dueDate: new Date(dueDate),
          description: description || null,
          source: 'MANUAL',
          createdById: actor.id,
          ...(studentPaymentPlanId ? { studentPaymentPlanId } : {}),
          ...(installmentNumber !== undefined ? { installmentNumber } : {}),
        },
        include: { student: true, feeType: true },
      });
      await audit(tx, actor, {
        action: 'CREATE', entityType: 'FEE', entityId: f.id,
        summary: `Cuota "${f.description || f.feeType.name}" por ${formatCOP(f.amount)} a ${f.student.name} ${f.student.lastName || ''}`,
        after: { amount: f.amount, dueDate: f.dueDate, feeTypeId: f.feeTypeId, description: f.description },
      });
      return f;
    });
    res.status(201).json(fee);
  } catch (error) {
    sendError(res, error, 'Error al crear cuota');
  }
}

/**
 * PUT /fees/:id
 * - Fecha de vencimiento y descripción: cambio directo (queda en bitácora).
 * - Valor o tipo: requiere aprobación → crea solicitud EDIT_FEE (responde 202).
 */
export async function updateFee(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const feeId = toInt(req.params.id);
    const { amount, dueDate, description, feeTypeId, reason } = req.body;

    const current = await prisma.fee.findUnique({ where: { id: feeId } });
    if (!current) throw new HttpError(404, 'Cuota no encontrada');

    const sensitive: Record<string, unknown> = {};
    if (amount !== undefined && toPesos(amount) !== current.amount) sensitive.amount = toPesos(amount);
    if (feeTypeId !== undefined && Number(feeTypeId) !== current.feeTypeId) sensitive.feeTypeId = Number(feeTypeId);

    const direct: { dueDate?: string; description?: string | null } = {};
    if (dueDate !== undefined && new Date(dueDate).getTime() !== current.dueDate.getTime()) direct.dueDate = dueDate;
    if (description !== undefined && (description || null) !== current.description) direct.description = description || null;

    let updated = current;
    if (Object.keys(direct).length) {
      updated = await withTx(tx => editFee(tx, actor, feeId, direct));
    }
    if (Object.keys(sensitive).length) {
      const request = await createApprovalRequest(actor, 'EDIT_FEE', { feeId, changes: sensitive }, reason);
      return res.status(202).json({ message: 'El cambio de valor requiere aprobacion. Solicitud enviada.', request, fee: updated });
    }
    res.json(updated);
  } catch (error) {
    sendError(res, error, 'Error al actualizar cuota');
  }
}

/** POST /fees/:id/void-request */
export async function requestVoidFee(req: AuthRequest, res: Response) {
  try {
    const request = await createApprovalRequest(actorOf(req), 'VOID_FEE', { feeId: toInt(req.params.id) }, req.body.reason);
    res.status(202).json({ message: 'Solicitud de anulacion enviada para aprobacion', request });
  } catch (error) {
    sendError(res, error, 'Error al solicitar anulacion');
  }
}

/** POST /fees/:id/discount-request */
export async function requestDiscount(req: AuthRequest, res: Response) {
  try {
    const { discount, reason } = req.body;
    const request = await createApprovalRequest(
      actorOf(req), 'DISCOUNT_FEE',
      { feeId: toInt(req.params.id), discount: toPesos(discount, 'descuento'), discountReason: reason },
      reason,
    );
    res.status(202).json({ message: 'Solicitud de descuento enviada para aprobacion', request });
  } catch (error) {
    sendError(res, error, 'Error al solicitar descuento');
  }
}

/** Resumen del mes (excluye anulados) */
export async function getFinanceSummary(req: AuthRequest, res: Response) {
  try {
    const { organizationId } = req.query;
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
    const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);

    const orgId = organizationId ? toInt(organizationId, 'organizationId') : undefined;
    const transWhere: any = { status: 'completed', ...(orgId ? { organizationId: orgId } : {}) };

    const [monthlyIncome, monthlyExpense, prevIncome] = await Promise.all([
      prisma.transaction.aggregate({ where: { ...transWhere, type: 'INCOME', date: { gte: startOfMonth, lte: endOfMonth } }, _sum: { amount: true } }),
      prisma.transaction.aggregate({ where: { ...transWhere, type: 'EXPENSE', date: { gte: startOfMonth, lte: endOfMonth } }, _sum: { amount: true } }),
      prisma.transaction.aggregate({ where: { ...transWhere, type: 'INCOME', date: { gte: prevStart, lte: prevEnd } }, _sum: { amount: true } }),
    ]);

    const unpaid = await prisma.fee.findMany({
      where: { status: { in: ['PENDING', 'PARTIAL'] }, ...(orgId ? { student: { organizationId: orgId } } : {}) },
      include: { allocations: { include: { payment: { select: { status: true } } } } },
    });
    const today = startOfDay(now);
    let pendingFees = 0;
    let overdueFees = 0;
    for (const f of unpaid) {
      const d = decorateFee(f);
      if (f.dueDate < today) overdueFees += d.balance;
      else pendingFees += d.balance;
    }

    const currentIncome = monthlyIncome._sum.amount || 0;
    const previousIncome = prevIncome._sum.amount || 0;
    const growth = previousIncome > 0 ? ((currentIncome - previousIncome) / previousIncome) * 100 : 0;
    const pendingApprovals = await prisma.approvalRequest.count({ where: { status: 'PENDING' } });
    const openCashSessions = await prisma.cashSession.count({ where: { status: 'OPEN' } });

    res.json({
      monthlyIncome: currentIncome,
      monthlyExpense: monthlyExpense._sum.amount || 0,
      pendingFees,
      overdueFees,
      incomeGrowth: Math.round(growth * 10) / 10,
      pendingApprovals,
      openCashSessions,
    });
  } catch (error) {
    sendError(res, error, 'Error al obtener resumen financiero');
  }
}

// Tipos de cuota
export async function getFeeTypes(_req: AuthRequest, res: Response) {
  try {
    res.json(await prisma.feeType.findMany({ orderBy: { sortOrder: 'asc' } }));
  } catch (error) {
    sendError(res, error, 'Error al obtener tipos de cuota');
  }
}

export async function createFeeType(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const ft = await withTx(async tx => {
      const f = await tx.feeType.create({ data: { name: req.body.name } });
      await audit(tx, actor, { action: 'CREATE', entityType: 'FEE_TYPE', entityId: f.id, summary: `Tipo de cuota "${f.name}"` });
      return f;
    });
    res.status(201).json(ft);
  } catch (error) {
    sendError(res, error, 'Error al crear tipo de cuota');
  }
}

export async function deleteFeeType(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const id = toInt(req.params.id);
    await withTx(async tx => {
      const used = await tx.fee.count({ where: { feeTypeId: id } });
      if (used > 0) throw new HttpError(409, `No se puede eliminar: hay ${used} cuotas con este tipo`);
      const f = await tx.feeType.delete({ where: { id } });
      await audit(tx, actor, { action: 'DELETE', entityType: 'FEE_TYPE', entityId: id, summary: `Eliminado tipo de cuota "${f.name}"` });
    });
    res.json({ message: 'Tipo de cuota eliminado' });
  } catch (error) {
    sendError(res, error, 'Error al eliminar tipo de cuota');
  }
}
