import { Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { can } from '../config/permissions';
import { actorOf } from '../middleware/auth';
import { HttpError, sendError, toInt, formatCOP } from '../utils/httpError';
import { auditNow } from '../services/audit.service';
import { createApprovalRequest } from '../services/approval.service';
import { studentScopeOf, studentInScope } from '../services/scope.service';
import { createEnrollment, changeEnrollmentStatus, suggestFor, pendingForSession, isProgram, currentSessionOf } from '../services/enrollment.service';


/** Todo lo que necesita el asistente «Matricular» en una sola consulta */
export async function getEnrollmentOptions(req: AuthRequest, res: Response) {
  try {
    const orgs = await prisma.organization.findMany({ orderBy: { id: 'asc' } });
    const [sessions, classes, sedes, plans] = await Promise.all([
      prisma.academicSession.findMany({ where: { organizationId: { not: null } }, orderBy: { startDate: 'asc' } }),
      prisma.class.findMany({ where: { organizationId: { not: null } }, include: { sections: { orderBy: { name: 'asc' } } }, orderBy: { order: 'asc' } }),
      prisma.sede.findMany({ orderBy: { name: 'asc' } }),
      prisma.paymentPlan.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, description: true, enrollmentFee: true, tuitionAmount: true, discountPercent: true, installments: true, frequency: true } }),
    ]);
    res.json({
      organizations: orgs.map(o => {
        const own = sessions.filter(s => s.organizationId === o.id);
        return {
          id: o.id, name: o.name, code: o.code,
          sessions: own,
          currentSessionId: currentSessionOf(own)?.id ?? null,
          classes: classes.filter(c => c.organizationId === o.id).map(c => ({ ...c, isProgram: isProgram(c) })),
          sedes: sedes.filter(s => s.organizationId === o.id),
        };
      }),
      plans,
      canEditPrices: can(req.user!.role, 'FIN_MANAGE'),
      canManage: can(req.user!.role, 'ENROLL_MANAGE'),
    });
  } catch (error) {
    sendError(res, error, 'Error al cargar opciones de matrícula');
  }
}

export async function listEnrollments(req: AuthRequest, res: Response) {
  try {
    const where: any = {};
    if (req.query.sessionId) where.academicSessionId = toInt(req.query.sessionId, 'sessionId');
    if (req.query.organizationId) where.organizationId = toInt(req.query.organizationId, 'organizationId');
    if (req.query.classId) where.classId = toInt(req.query.classId, 'classId');
    if (req.query.status) where.status = String(req.query.status);
    const q = String(req.query.q || '').trim();
    if (q) where.student = { OR: [{ name: { contains: q } }, { lastName: { contains: q } }, { numeroIdentificacion: { contains: q } }, { admissionNo: { contains: q } }] };
    const rows = await prisma.enrollment.findMany({
      where,
      include: {
        student: { select: { id: true, name: true, lastName: true, admissionNo: true, numeroIdentificacion: true } },
        class: { select: { id: true, name: true } }, section: { select: { id: true, name: true } }, session: { select: { id: true, name: true } },
      },
      orderBy: [{ enrolledAt: 'desc' }],
      take: 500,
    });
    const sedes = new Map((await prisma.sede.findMany()).map(s => [s.id, s.name]));
    res.json(rows.map(r => ({ ...r, sedeName: r.sedeId ? sedes.get(r.sedeId) || null : null })));
  } catch (error) {
    sendError(res, error, 'Error al listar matrículas');
  }
}

export async function getPending(req: AuthRequest, res: Response) {
  try {
    res.json(await pendingForSession(toInt(req.query.sessionId, 'sessionId')));
  } catch (error) {
    sendError(res, error, 'Error al calcular pendientes');
  }
}

export async function getSuggestion(req: AuthRequest, res: Response) {
  try {
    res.json(await suggestFor(toInt(req.query.studentId, 'studentId'), toInt(req.query.sessionId, 'sessionId')));
  } catch (error) {
    sendError(res, error, 'Error al sugerir curso');
  }
}

export async function getStudentEnrollments(req: AuthRequest, res: Response) {
  try {
    const studentId = toInt(req.params.studentId);
    if (!(await studentInScope(await studentScopeOf(req.user), studentId))) throw new HttpError(404, 'Estudiante no encontrado');
    const rows = await prisma.enrollment.findMany({
      where: { studentId },
      include: { class: { select: { id: true, name: true } }, section: { select: { id: true, name: true } }, session: { select: { id: true, name: true, type: true } }, organization: { select: { name: true } } },
      orderBy: [{ enrolledAt: 'desc' }, { id: 'desc' }],
    });
    res.json(rows);
  } catch (error) {
    sendError(res, error, 'Error al obtener matrículas');
  }
}

export async function postEnrollment(req: AuthRequest, res: Response) {
  try {
    res.status(201).json(await createEnrollment(actorOf(req), req.body));
  } catch (error) {
    sendError(res, error, 'Error al matricular');
  }
}

export async function postEnrollmentStatus(req: AuthRequest, res: Response) {
  try {
    res.json(await changeEnrollmentStatus(actorOf(req), toInt(req.params.id), req.body.status, req.body.reason));
  } catch (error) {
    sendError(res, error, 'Error al cambiar el estado');
  }
}

export async function postVoidRequest(req: AuthRequest, res: Response) {
  try {
    const r = await createApprovalRequest(actorOf(req), 'VOID_ENROLLMENT', { enrollmentId: toInt(req.params.id) }, String(req.body.reason || ''));
    res.status(201).json({ request: r, message: `Solicitud #${r.id} enviada: debe aprobarla otro administrador` });
  } catch (error) {
    sendError(res, error, 'Error al solicitar la anulación');
  }
}

export async function getPeriods(req: AuthRequest, res: Response) {
  try {
    const sessions = await prisma.academicSession.findMany({ where: { organizationId: { not: null } }, orderBy: [{ organizationId: 'asc' }, { startDate: 'asc' }] });
    const counts = await prisma.enrollment.groupBy({ by: ['academicSessionId', 'status'], _count: true });
    res.json(sessions.map(s => ({
      ...s,
      counts: Object.fromEntries(counts.filter(c => c.academicSessionId === s.id).map(c => [c.status, c._count])),
    })));
  } catch (error) {
    sendError(res, error, 'Error al listar periodos');
  }
}

export async function postPeriod(req: AuthRequest, res: Response) {
  try {
    const { organizationId, name, type, startDate, endDate } = req.body;
    const org = await prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) throw new HttpError(404, 'Institución no encontrada');
    const start = new Date(startDate.slice(0, 10) + 'T00:00:00Z');
    const end = new Date(endDate.slice(0, 10) + 'T00:00:00Z');
    if (!(end > start)) throw new HttpError(400, 'La fecha final debe ser posterior a la inicial');
    const dup = await prisma.academicSession.findFirst({ where: { organizationId, name } });
    if (dup) throw new HttpError(409, `${org.name} ya tiene el periodo ${name}`);
    const s = await prisma.academicSession.create({ data: { organizationId, name, type, startDate: start, endDate: end, isActive: false } });
    await auditNow(actorOf(req), { action: 'CREATE', entityType: 'PERIOD', entityId: s.id, summary: `Periodo ${name} (${type.toLowerCase()}) de ${org.name}: ${startDate.slice(0, 10)} a ${endDate.slice(0, 10)}` });
    res.status(201).json(s);
  } catch (error) {
    sendError(res, error, 'Error al crear el periodo');
  }
}

export async function putClassPeriod(req: AuthRequest, res: Response) {
  try {
    const id = toInt(req.params.id);
    const before = await prisma.class.findUnique({ where: { id } });
    if (!before) throw new HttpError(404, 'Curso no encontrado');
    const fee = req.body.enrollmentFee === undefined ? before.enrollmentFee : (req.body.enrollmentFee || null);
    const tuition = req.body.tuitionAmount === undefined ? before.tuitionAmount : (req.body.tuitionAmount || null);
    const months = req.body.installments === undefined ? before.installments : (tuition ? req.body.installments || null : null);
    if (tuition && !months) throw new HttpError(400, 'Indique cuántos meses de pensión tiene el periodo');
    const c = await prisma.class.update({ where: { id }, data: { periodType: req.body.periodType, totalSemesters: req.body.totalSemesters, enrollmentFee: fee, tuitionAmount: tuition, installments: months } });
    const feeText = (c.enrollmentFee ? `, matrícula máxima ${formatCOP(c.enrollmentFee)}` : ', matrícula según el plan')
      + (c.tuitionAmount ? `, pensión ${formatCOP(c.tuitionAmount)} × ${c.installments} meses` : '');
    await auditNow(actorOf(req), { action: 'UPDATE', entityType: 'CLASS', entityId: id, summary: `${c.name}: duración ${c.periodType.toLowerCase()}${c.totalSemesters ? `, ${c.totalSemesters} semestres` : ''}${feeText}`, before: { periodType: before.periodType, totalSemesters: before.totalSemesters, enrollmentFee: before.enrollmentFee, tuitionAmount: before.tuitionAmount, installments: before.installments }, after: { periodType: c.periodType, totalSemesters: c.totalSemesters, enrollmentFee: c.enrollmentFee, tuitionAmount: c.tuitionAmount, installments: c.installments } });
    res.json(c);
  } catch (error) {
    sendError(res, error, 'Error al guardar el curso');
  }
}
