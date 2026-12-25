import { Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { HttpError, sendError, toInt, toPesos, formatCOP } from '../utils/httpError';
import { actorOf } from '../middleware/auth';
import { audit } from '../services/audit.service';
import { withTx, decorateFee, daysBetween, startOfDay } from '../services/finance.service';

const BUCKETS = [
  { key: 'notDue', label: 'Por vencer' },
  { key: 'd1_30', label: '1-30 dias' },
  { key: 'd31_60', label: '31-60 dias' },
  { key: 'd61_90', label: '61-90 dias' },
  { key: 'd90p', label: 'Mas de 90 dias' },
] as const;
type BucketKey = (typeof BUCKETS)[number]['key'];

function bucketFor(daysOverdue: number): BucketKey {
  if (daysOverdue <= 0) return 'notDue';
  if (daysOverdue <= 30) return 'd1_30';
  if (daysOverdue <= 60) return 'd31_60';
  if (daysOverdue <= 90) return 'd61_90';
  return 'd90p';
}

/**
 * GET /finance-reports/aging — cartera por edades y listado de morosos.
 * Filtros: organizationId, classId, sedeId, minDaysOverdue, onlyOverdue
 */
export async function aging(req: AuthRequest, res: Response) {
  try {
    const { organizationId, classId, sedeId, minDaysOverdue, onlyOverdue } = req.query;
    const studentWhere: any = { status: 'active' };
    if (organizationId) studentWhere.organizationId = toInt(organizationId, 'organizationId');
    if (classId) studentWhere.classId = toInt(classId, 'classId');
    if (sedeId) studentWhere.sedeId = toInt(sedeId, 'sedeId');

    const fees = await prisma.fee.findMany({
      where: { status: { in: ['PENDING', 'PARTIAL'] }, student: studentWhere },
      include: {
        allocations: { include: { payment: { select: { status: true } } } },
        feeType: { select: { name: true } },
        student: {
          select: {
            id: true, name: true, lastName: true, admissionNo: true, numeroIdentificacion: true, phone: true,
            acudienteNombre: true, acudienteTelefono: true, fatherName: true, fatherPhone: true, motherName: true, motherPhone: true,
            class: { select: { id: true, name: true } }, section: { select: { name: true } }, organization: { select: { id: true, name: true } },
          },
        },
      },
    });

    const today = startOfDay(new Date());
    const rows = new Map<number, any>();
    const totals: Record<BucketKey, number> & { total: number } = { notDue: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90p: 0, total: 0 };

    for (const f of fees) {
      const d = decorateFee(f);
      if (d.balance <= 0) continue;
      const overdueDays = daysBetween(f.dueDate, today);
      const b = bucketFor(overdueDays);
      const s = f.student;
      let row = rows.get(s.id);
      if (!row) {
        row = {
          student: s,
          contactName: s.acudienteNombre || s.fatherName || s.motherName || null,
          contactPhone: s.acudienteTelefono || s.fatherPhone || s.motherPhone || s.phone || null,
          notDue: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90p: 0,
          overdueTotal: 0, total: 0, maxDaysOverdue: 0, overdueFees: 0, oldestOverdue: null as null | string,
        };
        rows.set(s.id, row);
      }
      row[b] += d.balance;
      row.total += d.balance;
      totals[b] += d.balance;
      totals.total += d.balance;
      if (overdueDays > 0) {
        row.overdueTotal += d.balance;
        row.overdueFees++;
        if (overdueDays > row.maxDaysOverdue) {
          row.maxDaysOverdue = overdueDays;
          row.oldestOverdue = `${f.description || f.feeType.name}${f.installmentNumber ? ` #${f.installmentNumber}` : ''}`;
        }
      }
    }

    let list = [...rows.values()];
    const minDays = minDaysOverdue ? toInt(minDaysOverdue, 'minDaysOverdue') : 0;
    if (onlyOverdue === 'true' || minDays > 0) list = list.filter(r => r.overdueTotal > 0 && r.maxDaysOverdue >= Math.max(1, minDays));
    list.sort((a, b) => b.overdueTotal - a.overdueTotal || b.total - a.total);

    // Agregado por curso / programa
    const byClass: Record<string, { classId: number; className: string; organization: string; students: number; overdue: number; total: number }> = {};
    for (const r of list) {
      const k = String(r.student.class.id);
      byClass[k] ??= { classId: r.student.class.id, className: r.student.class.name, organization: r.student.organization?.name || '', students: 0, overdue: 0, total: 0 };
      byClass[k].students++;
      byClass[k].overdue += r.overdueTotal;
      byClass[k].total += r.total;
    }

    res.json({
      buckets: BUCKETS,
      totals,
      debtorsCount: list.filter(r => r.overdueTotal > 0).length,
      rows: list,
      byClass: Object.values(byClass).sort((a, b) => b.overdue - a.overdue),
      generatedAt: new Date(),
    });
  } catch (error) {
    sendError(res, error, 'Error al calcular cartera');
  }
}

/** GET /finance-reports/collections — recaudo por cajero, día y medio de pago */
export async function collections(req: AuthRequest, res: Response) {
  try {
    const { from, to, organizationId } = req.query;
    const where: any = { status: 'ACTIVE', method: { not: 'BALANCE' } };
    if (organizationId) where.organizationId = toInt(organizationId, 'organizationId');
    const fromD = from ? new Date(`${from}T00:00:00`) : startOfDay(new Date(Date.now() - 30 * 86400000));
    const toD = to ? new Date(`${to}T23:59:59.999`) : new Date();
    where.paidAt = { gte: fromD, lte: toD };

    const payments = await prisma.payment.findMany({
      where,
      select: { amount: true, method: true, paidAt: true, source: true, receivedBy: { select: { id: true, name: true } } },
    });
    const byCashier: Record<number, { userId: number; name: string; count: number; total: number; byMethod: Record<string, number> }> = {};
    const byDay: Record<string, { day: string; count: number; total: number; byMethod: Record<string, number> }> = {};
    const bySource: Record<string, number> = {};
    for (const p of payments) {
      const c = (byCashier[p.receivedBy.id] ??= { userId: p.receivedBy.id, name: p.receivedBy.name, count: 0, total: 0, byMethod: {} });
      c.count++; c.total += p.amount; c.byMethod[p.method] = (c.byMethod[p.method] || 0) + p.amount;
      const day = p.paidAt.toISOString().slice(0, 10);
      const d = (byDay[day] ??= { day, count: 0, total: 0, byMethod: {} });
      d.count++; d.total += p.amount; d.byMethod[p.method] = (d.byMethod[p.method] || 0) + p.amount;
      bySource[p.source] = (bySource[p.source] || 0) + p.amount;
    }
    res.json({
      from: fromD, to: toD,
      total: payments.reduce((s, p) => s + p.amount, 0),
      count: payments.length,
      byCashier: Object.values(byCashier).sort((a, b) => b.total - a.total),
      byDay: Object.values(byDay).sort((a, b) => a.day.localeCompare(b.day)),
      bySource,
    });
  } catch (error) {
    sendError(res, error, 'Error al calcular recaudo');
  }
}

/** GET /finance-reports/voided — pagos anulados (quién cobró, quién pidió, quién aprobó) */
export async function voided(req: AuthRequest, res: Response) {
  try {
    const { from, to } = req.query;
    const where: any = { status: 'VOIDED' };
    if (from || to) {
      where.voidedAt = {};
      if (from) where.voidedAt.gte = new Date(`${from}T00:00:00`);
      if (to) where.voidedAt.lte = new Date(`${to}T23:59:59.999`);
    }
    const payments = await prisma.payment.findMany({
      where,
      include: {
        receipt: { select: { receiptNumber: true } },
        student: { select: { id: true, name: true, lastName: true } },
        receivedBy: { select: { id: true, name: true } },
      },
      orderBy: { voidedAt: 'desc' },
    });
    const requests = await prisma.approvalRequest.findMany({
      where: { type: 'VOID_PAYMENT', status: 'APPROVED', entityId: { in: payments.map(p => p.id) } },
      include: { requestedBy: { select: { name: true } }, reviewedBy: { select: { name: true } } },
    });
    res.json(payments.map(p => {
      const r = requests.find(x => x.entityId === p.id);
      return { ...p, requestedBy: r?.requestedBy.name, approvedBy: r?.reviewedBy?.name, requestId: r?.id };
    }));
  } catch (error) {
    sendError(res, error, 'Error al obtener anulaciones');
  }
}

/**
 * GET /finance-reports/receipt-sequence — control del consecutivo de recibos.
 * Como los recibos no se pueden borrar, NO debería haber huecos. Si aparece uno,
 * alguien borró una fila directamente en la base de datos.
 */
export async function receiptSequence(_req: AuthRequest, res: Response) {
  try {
    const receipts = await prisma.receipt.findMany({ select: { receiptNumber: true, status: true }, orderBy: { id: 'asc' } });
    const series: Record<string, { series: string; count: number; voided: number; first: number; last: number; gaps: number[] }> = {};
    for (const r of receipts) {
      const m = r.receiptNumber.match(/^(REC-[A-Z]+-\d{4})-(\d+)$/);
      if (!m) continue;
      const n = parseInt(m[2], 10);
      const s = (series[m[1]] ??= { series: m[1], count: 0, voided: 0, first: n, last: n, gaps: [] });
      s.count++;
      if (r.status === 'VOIDED') s.voided++;
      s.first = Math.min(s.first, n);
      s.last = Math.max(s.last, n);
    }
    const seqs = await prisma.sequence.findMany({ where: { key: { startsWith: 'REC:' } } });
    for (const s of Object.values(series)) {
      const nums = new Set(receipts.filter(r => r.receiptNumber.startsWith(s.series + '-')).map(r => parseInt(r.receiptNumber.split('-').pop()!, 10)));
      const [, prefix, year] = s.series.split('-');
      const issued = seqs.find(q => q.key === `REC:${prefix}:${year}`)?.value ?? s.last;
      for (let i = 1; i <= issued; i++) if (!nums.has(i)) s.gaps.push(i);
      (s as any).lastIssued = issued;
    }
    const list = Object.values(series);
    res.json({ ok: list.every(s => s.gaps.length === 0), series: list });
  } catch (error) {
    sendError(res, error, 'Error al verificar consecutivos');
  }
}

/**
 * POST /finance-reports/surcharges — recargos por mora.
 * body: { minDaysOverdue, amount? , percent?, organizationId?, dryRun }
 * Crea UNA cuota de recargo por cada cuota vencida que aún no tenga recargo.
 */
export async function applySurcharges(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const minDays = toInt(req.body.minDaysOverdue ?? 30, 'minDaysOverdue');
    const fixed = req.body.amount ? toPesos(req.body.amount) : 0;
    const percent = req.body.percent ? Number(req.body.percent) : 0;
    if (!fixed && !percent) throw new HttpError(400, 'Indique un valor fijo o un porcentaje');
    if (percent < 0 || percent > 100) throw new HttpError(400, 'Porcentaje invalido');
    const dryRun = req.body.dryRun !== false;
    const orgId = req.body.organizationId ? toInt(req.body.organizationId, 'organizationId') : undefined;

    const today = startOfDay(new Date());
    const limitDate = new Date(today.getTime() - minDays * 86400000);
    const overdue = await prisma.fee.findMany({
      where: {
        status: { in: ['PENDING', 'PARTIAL'] },
        source: { not: 'SURCHARGE' },
        dueDate: { lt: limitDate },
        ...(orgId ? { student: { organizationId: orgId } } : {}),
      },
      include: {
        feeType: true,
        allocations: { include: { payment: { select: { status: true } } } },
        student: { select: { id: true, name: true, lastName: true } },
      },
    });
    const existing = await prisma.fee.findMany({ where: { source: 'SURCHARGE', status: { not: 'VOIDED' } }, select: { description: true } });
    const already = new Set(existing.map(e => e.description));

    const plan = overdue
      .map(f => {
        const d = decorateFee(f);
        const amount = fixed || Math.round((d.balance * percent) / 100);
        const description = `Recargo por mora — cuota #${f.id}`;
        return { fee: f, balance: d.balance, amount, description };
      })
      .filter(p => p.balance > 0 && p.amount > 0 && !already.has(p.description));

    if (dryRun) {
      return res.json({
        dryRun: true,
        count: plan.length,
        total: plan.reduce((s, p) => s + p.amount, 0),
        items: plan.map(p => ({ studentId: p.fee.student.id, student: `${p.fee.student.name} ${p.fee.student.lastName || ''}`, fee: p.fee.description || p.fee.feeType.name, dueDate: p.fee.dueDate, balance: p.balance, surcharge: p.amount })),
      });
    }

    const surchargeType = await prisma.feeType.findFirst({ where: { name: 'Recargo por mora' } })
      ?? await prisma.feeType.create({ data: { name: 'Recargo por mora', sortOrder: 50 } });

    const created = await withTx(async tx => {
      let n = 0;
      for (const p of plan) {
        await tx.fee.create({
          data: {
            studentId: p.fee.studentId, feeTypeId: surchargeType.id, amount: p.amount, dueDate: today,
            description: p.description, source: 'SURCHARGE', createdById: actor.id,
          },
        });
        n++;
      }
      await audit(tx, actor, {
        action: 'SURCHARGE', entityType: 'FEE', entityId: null,
        summary: `Recargos por mora aplicados: ${n} cuotas por ${formatCOP(plan.reduce((s, p) => s + p.amount, 0))} (${fixed ? formatCOP(fixed) + ' fijo' : percent + '%'}, mas de ${minDays} dias)`,
      });
      return n;
    }, 1);
    res.json({ dryRun: false, created });
  } catch (error) {
    sendError(res, error, 'Error al aplicar recargos');
  }
}
