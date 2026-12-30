import prisma from '../config/database';
import { can } from '../config/permissions';
import { HttpError, formatCOP } from '../utils/httpError';
import { audit, Actor } from './audit.service';
import { Tx, withTx, feePaid, voidFee } from './finance.service';
import { nextSequence, orgPrefix } from './sequence.service';

/**
 * Matrícula por periodo.
 *
 * Reglas de las instituciones (rectoría, dic. 2026):
 *  - Minerva matricula por año. La única excepción es el Ciclo V (10°): dura un semestre y,
 *    al pasar al Ciclo VI (11°) en julio o noviembre, se hace una matrícula nueva con su cobro.
 *  - Fundisalud matricula por semestre: cada semestre del programa es una matrícula.
 *
 * Una matrícula nunca se borra. Si se hizo por error se ANULA con aprobación de otra persona.
 */

export const ENROLLMENT_STATUS = ['ACTIVA', 'APROBADA', 'REPROBADA', 'RETIRADA', 'GRADUADA', 'ANULADA'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUS)[number];
/** Cómo termina la matrícula anterior cuando se crea una nueva, o cuando se cierra a mano */
export const CLOSING_STATUS = ['APROBADA', 'REPROBADA', 'RETIRADA', 'GRADUADA'] as const;
export type ClosingStatus = (typeof CLOSING_STATUS)[number];

export const ENROLLMENT_LABEL: Record<EnrollmentStatus, string> = {
  ACTIVA: 'Activa',
  APROBADA: 'Aprobada',
  REPROBADA: 'Reprobada',
  RETIRADA: 'Retirada',
  GRADUADA: 'Graduada',
  ANULADA: 'Anulada',
};

type ClassLite = { id: number; name: string; order: number; category: string; periodType: string; totalSemesters: number | null; organizationId: number | null };

/** Programa técnico por semestres (Fundisalud). Ciclo V y VI de Minerva son semestrales pero no llevan número de semestre. */
export function isProgram(c: { category: string; totalSemesters: number | null }) {
  return c.category === 'TECNICA' || (c.totalSemesters ?? 0) > 0;
}

async function enrollmentNumber(tx: Tx, orgCode: string, year: number) {
  const prefix = orgPrefix(orgCode);
  const n = await nextSequence(tx as any, `MAT:${prefix}:${year}`);
  return `MAT-${prefix}-${year}-${String(n).padStart(5, '0')}`;
}

/** Igual que utils/generateAdmissionNo, pero dentro de la transacción */
async function nextAdmissionNo(tx: Tx) {
  const year = new Date().getFullYear();
  const last = await tx.student.findFirst({ where: { admissionNo: { startsWith: `${year}-` } }, orderBy: { admissionNo: 'desc' } });
  const n = last ? parseInt(last.admissionNo.split('-')[1], 10) + 1 : 1;
  return `${year}-${String(n).padStart(3, '0')}`;
}

function addMonths(d: Date, months: number) {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + months);
  // 31 de enero + 1 mes = 28/29 de febrero, no 3 de marzo
  const lastDay = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, lastDay));
  return r;
}

function parseDay(value: string | undefined | null, field: string): Date {
  const d = value ? new Date(String(value).slice(0, 10) + 'T00:00:00Z') : null;
  if (!d || isNaN(d.getTime())) throw new HttpError(400, `${field} invalida`);
  return d;
}

// ---------------------------------------------------------------------------
// Sugerencia: qué le toca al estudiante en el periodo elegido
// ---------------------------------------------------------------------------

export interface Suggestion {
  classId: number | null;
  sectionId: number | null;
  sedeId: number | null;
  semester: number | null;
  previousOutcome: ClosingStatus;
  note: string;
}

async function nextClassInOrg(c: ClassLite) {
  return prisma.class.findFirst({
    where: { organizationId: c.organizationId, order: { gt: c.order }, category: c.category },
    orderBy: { order: 'asc' },
  });
}

async function sameSectionName(classId: number, sectionName?: string | null) {
  const sections = await prisma.section.findMany({ where: { classId }, orderBy: { name: 'asc' } });
  return (sectionName && sections.find(s => s.name === sectionName)) || sections[0] || null;
}

export async function suggestFor(studentId: number, sessionId: number): Promise<{ last: any; suggestion: Suggestion }> {
  const session = await prisma.academicSession.findUnique({ where: { id: sessionId } });
  if (!session) throw new HttpError(404, 'Periodo no encontrado');
  const student = await prisma.student.findUnique({ where: { id: studentId }, include: { class: true, section: true } });
  if (!student) throw new HttpError(404, 'Estudiante no encontrado');

  const last = await prisma.enrollment.findFirst({
    where: { studentId, status: { not: 'ANULADA' } },
    orderBy: [{ enrolledAt: 'desc' }, { id: 'desc' }],
    include: { class: true, section: true, session: true },
  });

  const base: Suggestion = {
    classId: student.classId, sectionId: student.sectionId, sedeId: student.sedeId,
    semester: student.semester, previousOutcome: 'APROBADA', note: '',
  };
  if (!last) return { last: null, suggestion: { ...base, note: 'Primera matrícula en el sistema.' } };

  const c = last.class as ClassLite;
  const sede = last.sedeId ?? student.sedeId;

  // Otra institución: no se sugiere curso
  if (session.organizationId && last.organizationId !== session.organizationId) {
    return { last, suggestion: { ...base, classId: null, sectionId: null, sedeId: null, semester: null, note: 'Viene de otra institución: elija el curso.' } };
  }

  if (isProgram(c)) {
    // Fundisalud: mismo programa, semestre siguiente
    const sem = (last.semester || 1) + (last.academicSessionId === sessionId ? 0 : 1);
    if (c.totalSemesters && sem > c.totalSemesters) {
      return { last, suggestion: { ...base, classId: c.id, sectionId: last.sectionId, sedeId: sede, semester: c.totalSemesters, previousOutcome: 'GRADUADA', note: `Ya cursó los ${c.totalSemesters} semestres de ${c.name}. Si terminó, cierre su matrícula como graduada en lugar de matricularlo.` } };
    }
    // En 2026 no siempre se registró el semestre: se propone uno, pero hay que confirmarlo
    const note = last.semester ? `${c.name}: pasa al semestre ${sem}.` : `${c.name}: en ${last.session.name} no quedó registrado el semestre que cursó. Se propone el ${sem}; confírmelo antes de matricular.`;
    return { last, suggestion: { ...base, classId: c.id, sectionId: last.sectionId, sedeId: sede, semester: sem, note } };
  }

  // Minerva
  const next = await nextClassInOrg(c);
  if (last.academicSessionId === sessionId) {
    // Ya está matriculado en este periodo: solo aplica el paso de mitad de año (Ciclo V → Ciclo VI)
    if (c.periodType === 'SEMESTRAL' && next) {
      const sec = await sameSectionName(next.id, last.section?.name);
      return { last, suggestion: { ...base, classId: next.id, sectionId: sec?.id ?? null, sedeId: sede, semester: null, note: `${c.name} dura un semestre: pasa a ${next.name} con una matrícula nueva y su propio cobro (regla de rectoría).` } };
    }
    return { last, suggestion: { ...base, classId: c.id, sectionId: last.sectionId, sedeId: sede, semester: null, note: `Ya tiene matrícula ${last.number || ''} en ${c.name} para ${session.name}.` } };
  }
  if (!next) {
    return { last, suggestion: { ...base, classId: c.id, sectionId: last.sectionId, sedeId: sede, semester: null, previousOutcome: 'GRADUADA', note: `${c.name} es el último curso. Si terminó, cierre su matrícula como graduada.` } };
  }
  const sec = await sameSectionName(next.id, last.section?.name);
  return { last, suggestion: { ...base, classId: next.id, sectionId: sec?.id ?? null, sedeId: sede, semester: null, note: `Viene de ${c.name} (${last.session.name}): pasa a ${next.name}. Si repite, elija el mismo curso y marque la anterior como reprobada.` } };
}

// ---------------------------------------------------------------------------
// Matricular
// ---------------------------------------------------------------------------

export interface PaymentInput {
  paymentPlanId?: number | null;
  enrollmentFee: number;
  tuitionAmount: number;
  installments: number;
  /** Vencimiento de la matrícula */
  firstDueDate: string;
  /** Vencimiento de la primera mensualidad (por defecto, un mes después) */
  tuitionStartDate?: string | null;
}

export interface EnrollInput {
  studentId?: number | null;
  newStudent?: Record<string, any> | null;
  applicationId?: number | null;
  academicSessionId: number;
  classId: number;
  sectionId: number;
  sedeId?: number | null;
  semester?: number | null;
  previousOutcome?: ClosingStatus;
  payment?: PaymentInput | null;
  notes?: string | null;
}

const STUDENT_DATE_FIELDS = ['dateOfBirth', 'fechaExpedicion'];
const STUDENT_FIELDS = [
  'name', 'lastName', 'dateOfBirth', 'gender', 'email', 'phone', 'address', 'nationality',
  'tipoIdentificacion', 'numeroIdentificacion', 'fechaExpedicion', 'lugarExpedicion', 'lugarNacimiento',
  'tipoSalud', 'eps', 'responsableTipo', 'fatherName', 'fatherPhone', 'motherName', 'motherPhone',
  'acudienteNombre', 'acudienteTelefono', 'acudienteEmail', 'acudienteOcupacion',
];

function pickStudentData(src: Record<string, any>) {
  const out: Record<string, any> = {};
  for (const k of STUDENT_FIELDS) {
    const v = src[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = STUDENT_DATE_FIELDS.includes(k) ? new Date(String(v).slice(0, 10) + 'T00:00:00Z') : typeof v === 'string' ? v.trim() : v;
  }
  return out;
}

/** Datos del estudiante a partir de una solicitud de inscripción */
export function studentDataFromApplication(app: any): Record<string, any> {
  let extra: Record<string, any> = {};
  try { extra = JSON.parse(app.data || '{}'); } catch { /* datos viejos */ }
  return pickStudentData({
    name: app.firstName,
    lastName: app.lastName,
    tipoIdentificacion: app.docType,
    numeroIdentificacion: app.docNumber,
    dateOfBirth: app.birthDate ? new Date(app.birthDate).toISOString() : undefined,
    gender: app.gender,
    phone: app.phone,
    email: app.email,
    address: extra.address,
    lugarNacimiento: extra.birthPlace,
    eps: extra.eps,
    responsableTipo: app.isMinor ? 'ACUDIENTE' : undefined,
    acudienteNombre: app.guardianName,
    acudienteTelefono: app.guardianPhone,
    acudienteEmail: app.guardianEmail,
  });
}

async function placement(input: EnrollInput) {
  const session = await prisma.academicSession.findUnique({ where: { id: Number(input.academicSessionId) } });
  if (!session || !session.organizationId) throw new HttpError(400, 'Elija un periodo de matrícula de la institución');
  const cls = await prisma.class.findUnique({ where: { id: Number(input.classId) }, include: { organization: true } });
  if (!cls || !cls.organization) throw new HttpError(400, 'Curso invalido');
  if (cls.organizationId !== session.organizationId) throw new HttpError(400, `El curso ${cls.name} no es de la institución del periodo ${session.name}`);
  const section = await prisma.section.findUnique({ where: { id: Number(input.sectionId) } });
  if (!section || section.classId !== cls.id) throw new HttpError(400, 'El grupo no pertenece al curso elegido');
  let sedeId: number | null = null;
  if (input.sedeId) {
    const sede = await prisma.sede.findUnique({ where: { id: Number(input.sedeId) } });
    if (!sede || sede.organizationId !== cls.organizationId) throw new HttpError(400, 'La sede no es de la institución del curso');
    sedeId = sede.id;
  }
  let semester: number | null = null;
  if (isProgram(cls)) {
    semester = Number(input.semester);
    const max = cls.totalSemesters || 12;
    if (!Number.isInteger(semester) || semester < 1 || semester > max) throw new HttpError(400, `Semestre invalido para ${cls.name} (1 a ${max})`);
  }
  return { session, cls, org: cls.organization, section, sedeId, semester };
}

/** "· descuento 20 % en matrícula y 50 % en pensión" frente a los valores del curso */
function discountText(cls: { enrollmentFee: number | null; tuitionAmount: number | null }, pay: { enrollmentFee: number; tuitionAmount: number; installments: number }) {
  const pct = (base: number | null, v: number) => (base && v < base ? Math.round((1 - v / base) * 100) : 0);
  const parts: string[] = [];
  const d1 = pct(cls.enrollmentFee, pay.enrollmentFee); if (d1) parts.push(`${d1} % en matrícula`);
  const d2 = pay.installments ? pct(cls.tuitionAmount, pay.tuitionAmount) : 0; if (d2) parts.push(`${d2} % en pensión`);
  return parts.length ? ` · descuento ${parts.join(' y ')}` : '';
}

async function checkPayment(actor: Actor, p: PaymentInput, cls: { name: string; enrollmentFee: number | null; tuitionAmount: number | null; installments: number | null }) {
  const enrollmentFee = Math.round(Number(p.enrollmentFee) || 0);
  const tuitionAmount = Math.round(Number(p.tuitionAmount) || 0);
  const installments = Math.round(Number(p.installments) || 0);
  if (enrollmentFee < 0 || tuitionAmount < 0) throw new HttpError(400, 'Los valores no pueden ser negativos');
  if (installments < 0 || installments > 24) throw new HttpError(400, 'Numero de cuotas invalido (0 a 24)');
  if (installments > 0 && tuitionAmount <= 0) throw new HttpError(400, 'Indique el valor de la mensualidad');
  const firstDue = parseDay(p.firstDueDate, 'Fecha de la matrícula');
  const tuitionStart = p.tuitionStartDate ? parseDay(p.tuitionStartDate, 'Fecha de la primera mensualidad') : addMonths(firstDue, 1);

  let plan = null;
  if (p.paymentPlanId) {
    plan = await prisma.paymentPlan.findUnique({ where: { id: Number(p.paymentPlanId) } });
    if (!plan) throw new HttpError(400, 'Plan de pago no encontrado');
  }
  // Valores del curso: son el máximo; el descuento llega hasta el 50 %
  const gradeFee = cls.enrollmentFee ? Math.round(cls.enrollmentFee) : null;
  const gradeTuition = cls.tuitionAmount && cls.installments ? Math.round(cls.tuitionAmount) : null;
  if (gradeFee !== null) {
    if (enrollmentFee > gradeFee) throw new HttpError(400, `La matrícula de ${cls.name} no puede pasar de ${formatCOP(gradeFee)}`);
    if (enrollmentFee < Math.ceil(gradeFee / 2)) throw new HttpError(400, `El descuento de la matrícula llega hasta el 50 %: mínimo ${formatCOP(Math.ceil(gradeFee / 2))}`);
  }
  if (gradeTuition !== null && installments > 0) {
    if (tuitionAmount > gradeTuition) throw new HttpError(400, `La pensión de ${cls.name} no puede pasar de ${formatCOP(gradeTuition)}`);
    if (tuitionAmount < Math.ceil(gradeTuition / 2)) throw new HttpError(400, `El descuento de la pensión llega hasta el 50 %: mínimo ${formatCOP(Math.ceil(gradeTuition / 2))}`);
  }
  // Curso con valores completos: el asistente cobra exactamente eso, sin plan ni descuentos
  if (!can(actor.role, 'FIN_MANAGE') && gradeFee !== null && gradeTuition !== null) {
    if (enrollmentFee !== gradeFee || tuitionAmount !== gradeTuition || installments !== cls.installments) {
      throw new HttpError(403, 'Los descuentos solo los aplica administración o contabilidad');
    }
    return { plan: null, enrollmentFee, tuitionAmount, installments, firstDue, tuitionStart };
  }
  // Quien no maneja finanzas (asistente) cobra exactamente lo que dice el plan
  if (!can(actor.role, 'FIN_MANAGE')) {
    if (!plan) throw new HttpError(403, 'Elija un plan de pago. Solo administración o contabilidad pueden poner valores propios.');
    const planTuition = Math.round(plan.tuitionAmount * (1 - (plan.discountPercent || 0) / 100));
    const expectedFee = gradeFee ?? Math.round(plan.enrollmentFee);
    if (enrollmentFee !== expectedFee || tuitionAmount !== planTuition || installments !== plan.installments) {
      throw new HttpError(403, 'Solo administración o contabilidad pueden cambiar los valores del plan');
    }
  }
  return { plan, enrollmentFee, tuitionAmount, installments, firstDue, tuitionStart };
}

export async function createEnrollment(actor: Actor, input: EnrollInput) {
  if (!can(actor.role, 'ENROLL')) throw new HttpError(403, 'No tiene permisos para matricular');
  const where = await placement(input);
  const { session, cls, org, section, sedeId, semester } = where;
  const outcome: ClosingStatus = CLOSING_STATUS.includes(input.previousOutcome as ClosingStatus) ? (input.previousOutcome as ClosingStatus) : 'APROBADA';
  const pay = input.payment ? await checkPayment(actor, input.payment, cls) : null;

  const [matriculaType, mensualidadType] = await Promise.all([
    prisma.feeType.findFirst({ where: { name: { in: ['Matricula', 'Matrícula'] } } }),
    prisma.feeType.findFirst({ where: { name: 'Mensualidad' } }),
  ]);
  if (pay && ((pay.enrollmentFee > 0 && !matriculaType) || (pay.installments > 0 && !mensualidadType))) {
    throw new HttpError(500, 'Faltan los tipos de cuota "Matricula" o "Mensualidad" en Finanzas');
  }

  let application: any = null;
  if (input.applicationId) {
    application = await prisma.application.findUnique({ where: { id: Number(input.applicationId) } });
    if (!application) throw new HttpError(404, 'Solicitud no encontrada');
    if (application.status !== 'APROBADA') throw new HttpError(409, 'La solicitud debe estar aprobada (todos sus documentos obligatorios) para matricular');
    if (application.organizationId !== org.id) throw new HttpError(400, 'La solicitud es de otra institución');
  }

  return withTx(async tx => {
    // 1. El estudiante
    let student: any;
    let createdStudent = false;
    if (input.studentId) {
      student = await tx.student.findUnique({ where: { id: Number(input.studentId) } });
      if (!student) throw new HttpError(404, 'Estudiante no encontrado');
    } else {
      const data = { ...(application ? studentDataFromApplication(application) : {}), ...pickStudentData(input.newStudent || {}) };
      if (!data.name || String(data.name).length < 2) throw new HttpError(400, 'Nombre del estudiante requerido');
      if (!['Masculino', 'Femenino'].includes(data.gender)) throw new HttpError(400, 'Indique el sexo del estudiante (Masculino o Femenino)');
      if (data.numeroIdentificacion) {
        const dup = await tx.student.findFirst({ where: { numeroIdentificacion: String(data.numeroIdentificacion) } });
        if (dup) throw new HttpError(409, `Ya existe un estudiante con el documento ${data.numeroIdentificacion} (${dup.name} ${dup.lastName || ''}, ${dup.admissionNo}). Búsquelo y matricúlelo a él.`, { studentId: dup.id });
      }
      student = await tx.student.create({
        data: {
          ...(data as any),
          admissionNo: await nextAdmissionNo(tx),
          classId: cls.id, sectionId: section.id, organizationId: org.id, sedeId, semester,
        },
      });
      createdStudent = true;
      await audit(tx, actor, { action: 'CREATE', entityType: 'STUDENT', entityId: student.id, summary: `Estudiante creado al matricular: ${student.name} ${student.lastName || ''} (${student.admissionNo})${application ? ` desde la solicitud ${application.number}` : ''}`, after: data });
    }

    // 2. Una sola matrícula por estudiante, periodo y curso (y semestre)
    const dup = await tx.enrollment.findFirst({
      where: { studentId: student.id, academicSessionId: session.id, classId: cls.id, semester, status: { not: 'ANULADA' } },
    });
    if (dup) throw new HttpError(409, `Ya tiene la matrícula ${dup.number || '(histórica)'} en ${cls.name} para ${session.name}`);

    // 3. Se cierran las matrículas activas anteriores
    const previous = await tx.enrollment.findMany({ where: { studentId: student.id, status: 'ACTIVA' }, orderBy: { enrolledAt: 'desc' } });
    const number = await enrollmentNumber(tx, org.code, session.startDate.getUTCFullYear());
    for (const p of previous) {
      await tx.enrollment.update({ where: { id: p.id }, data: { status: outcome, endedAt: new Date(), endReason: `Cerrada al matricular ${number}` } });
    }

    // 4. La matrícula
    const enrollment = await tx.enrollment.create({
      data: {
        number, studentId: student.id, organizationId: org.id, sedeId, academicSessionId: session.id,
        classId: cls.id, sectionId: section.id, semester, status: 'ACTIVA',
        source: application ? 'INSCRIPCION' : 'MANUAL', applicationId: application?.id ?? null,
        promotedFromId: previous[0]?.id ?? null, enrolledById: actor.id, notes: input.notes?.trim() || null,
      },
    });

    // 5. El estudiante queda con la ubicación de su matrícula vigente
    await tx.student.update({
      where: { id: student.id },
      data: { classId: cls.id, sectionId: section.id, organizationId: org.id, sedeId, semester, status: 'active', exalumno: false, fechaSalida: null },
    });

    // 6. Cobros
    let fees = 0;
    let studentPaymentPlanId: number | null = null;
    if (pay) {
      await tx.studentPaymentPlan.updateMany({ where: { studentId: student.id, active: true }, data: { active: false, endDate: new Date() } });
      if (pay.plan) {
        const spp = await tx.studentPaymentPlan.create({
          data: {
            studentId: student.id, paymentPlanId: pay.plan.id, enrollmentId: enrollment.id,
            customTuition: pay.tuitionAmount !== Math.round(pay.plan.tuitionAmount) ? pay.tuitionAmount : null,
            startDate: pay.firstDue, active: true,
          },
        });
        studentPaymentPlanId = spp.id;
        await tx.enrollment.update({ where: { id: enrollment.id }, data: { studentPaymentPlanId } });
      }
      const label = `${cls.name}${semester ? ` · semestre ${semester}` : ''} · ${session.name}`;
      const rows: any[] = [];
      if (pay.enrollmentFee > 0) {
        rows.push({ feeTypeId: matriculaType!.id, amount: pay.enrollmentFee, dueDate: pay.firstDue, description: `Matrícula ${label}`, installmentNumber: 0 });
      }
      for (let i = 1; i <= pay.installments; i++) {
        rows.push({ feeTypeId: mensualidadType!.id, amount: pay.tuitionAmount, dueDate: addMonths(pay.tuitionStart, i - 1), description: `Mensualidad ${i} de ${pay.installments} · ${label}`, installmentNumber: i });
      }
      if (rows.length) {
        await tx.fee.createMany({
          data: rows.map(r => ({ ...r, studentId: student.id, status: 'PENDING', source: 'PLAN', studentPaymentPlanId, enrollmentId: enrollment.id, createdById: actor.id })),
        });
      }
      fees = rows.length;
    }

    // 7. La solicitud queda matriculada y sus documentos pasan al expediente
    if (application) {
      const upd = await tx.application.updateMany({
        where: { id: application.id, status: 'APROBADA' },
        data: { status: 'MATRICULADA', studentId: student.id, enrollmentId: enrollment.id, decidedAt: new Date(), reviewerId: actor.id },
      });
      if (upd.count !== 1) throw new HttpError(409, 'La solicitud cambió mientras se matriculaba; vuelva a abrirla');
      await tx.studentDocument.updateMany({ where: { applicationId: application.id }, data: { studentId: student.id } });
    }

    const money = pay
      ? `Cobros: ${pay.enrollmentFee > 0 ? `matrícula ${formatCOP(pay.enrollmentFee)}` : 'sin matrícula'}${pay.installments ? ` + ${pay.installments} mensualidades de ${formatCOP(pay.tuitionAmount)}` : ''}${pay.plan ? ` (plan "${pay.plan.name}")` : cls.enrollmentFee ? ' (valores del curso)' : ' (valores propios)'}${discountText(cls, pay)}`
      : 'Sin cobros generados';
    await audit(tx, actor, {
      action: 'ENROLL', entityType: 'ENROLLMENT', entityId: enrollment.id,
      summary: `Matrícula ${number}: ${student.name} ${student.lastName || ''} en ${cls.name}${semester ? ` semestre ${semester}` : ''} (${org.name}, ${session.name}). ${money}.${previous.length ? ` Anterior cerrada como ${ENROLLMENT_LABEL[outcome].toLowerCase()}.` : ''}${application ? ` Desde la solicitud ${application.number}.` : ''}`,
      after: { enrollmentId: enrollment.id, studentId: student.id, classId: cls.id, sectionId: section.id, sedeId, semester, sessionId: session.id, payment: pay ? { planId: pay.plan?.id ?? null, enrollmentFee: pay.enrollmentFee, tuitionAmount: pay.tuitionAmount, installments: pay.installments } : null },
    });

    return { enrollment: { ...enrollment, studentPaymentPlanId }, studentId: student.id, createdStudent, feesCreated: fees };
  });
}

// ---------------------------------------------------------------------------
// Cerrar o reabrir una matrícula (retiro, graduación, promoción manual)
// ---------------------------------------------------------------------------

export async function changeEnrollmentStatus(actor: Actor, id: number, status: string, reason: string) {
  if (!can(actor.role, 'ENROLL_MANAGE')) throw new HttpError(403, 'Solo administración cambia el estado de una matrícula');
  if (!reason || reason.trim().length < 5) throw new HttpError(400, 'Explique el motivo');
  if (status !== 'ACTIVA' && !CLOSING_STATUS.includes(status as ClosingStatus)) throw new HttpError(400, 'Estado invalido');

  return withTx(async tx => {
    const e = await tx.enrollment.findUnique({ where: { id }, include: { student: true, class: true, session: true } });
    if (!e) throw new HttpError(404, 'Matrícula no encontrada');
    if (e.status === 'ANULADA') throw new HttpError(409, 'La matrícula está anulada');
    if (e.status === status) throw new HttpError(409, 'La matrícula ya tiene ese estado');
    const newer = await tx.enrollment.findFirst({ where: { studentId: e.studentId, id: { not: e.id }, enrolledAt: { gt: e.enrolledAt }, status: { not: 'ANULADA' } } });
    if (status === 'ACTIVA') {
      if (newer) throw new HttpError(409, `No se puede reabrir: el estudiante tiene una matrícula posterior (${newer.number || 'histórica'})`);
      const otherActive = await tx.enrollment.findFirst({ where: { studentId: e.studentId, status: 'ACTIVA', id: { not: e.id } } });
      if (otherActive) throw new HttpError(409, 'El estudiante ya tiene otra matrícula activa');
    } else if (e.status !== 'ACTIVA') {
      throw new HttpError(409, 'Primero reabra la matrícula');
    }

    await tx.enrollment.update({
      where: { id },
      data: status === 'ACTIVA' ? { status, endedAt: null, endReason: null } : { status, endedAt: new Date(), endReason: reason.trim() },
    });
    // La ficha del estudiante refleja su matrícula más reciente
    if (!newer) {
      const studentStatus = status === 'ACTIVA' ? 'active' : status === 'RETIRADA' ? 'inactive' : status === 'GRADUADA' ? 'graduated' : e.student.status;
      await tx.student.update({ where: { id: e.studentId }, data: { status: studentStatus, ...(status === 'GRADUADA' ? { exalumno: true, fechaSalida: new Date() } : {}) } });
    }
    await audit(tx, actor, {
      action: 'UPDATE', entityType: 'ENROLLMENT', entityId: id,
      summary: `Matrícula ${e.number || '#' + e.id} de ${e.student.name} ${e.student.lastName || ''} (${e.class.name}, ${e.session.name}): ${ENROLLMENT_LABEL[e.status as EnrollmentStatus]} → ${ENROLLMENT_LABEL[status as EnrollmentStatus]}. Motivo: ${reason.trim()}`,
      before: { status: e.status }, after: { status },
    });
    return tx.enrollment.findUnique({ where: { id } });
  });
}

// ---------------------------------------------------------------------------
// Anular (solo por solicitud aprobada por otra persona: ver approval.service)
// ---------------------------------------------------------------------------

export async function describeVoidEnrollment(enrollmentId: number) {
  const e = await prisma.enrollment.findUnique({ where: { id: enrollmentId }, include: { student: true, class: true, session: true } });
  if (!e) throw new HttpError(404, 'Matrícula no encontrada');
  if (e.status === 'ANULADA') throw new HttpError(409, 'La matrícula ya está anulada');
  if (e.source === 'HISTORICO') throw new HttpError(409, 'Las matrículas históricas de 2026 no se anulan: ciérrela como retirada si no corresponde');
  const fees = await prisma.fee.findMany({ where: { enrollmentId, status: { not: 'VOIDED' } } });
  for (const f of fees) {
    const paid = await feePaid(prisma as unknown as Tx, f.id);
    if (paid > 0) throw new HttpError(409, `La matrícula tiene pagos (${formatCOP(paid)} en "${f.description || 'una cuota'}"): primero solicite anular esos recibos`);
  }
  return {
    entityType: 'ENROLLMENT', entityId: e.id,
    summary: `Anular matrícula ${e.number} de ${e.student.name} ${e.student.lastName || ''} (${e.class.name}, ${e.session.name})${fees.length ? ` y sus ${fees.length} cobros sin pagar` : ''}`,
  };
}

export async function voidEnrollment(tx: Tx, actor: Actor, enrollmentId: number, reason: string) {
  const e = await tx.enrollment.findUnique({ where: { id: enrollmentId }, include: { student: true } });
  if (!e) throw new HttpError(404, 'Matrícula no encontrada');
  if (e.status === 'ANULADA') throw new HttpError(409, 'La matrícula ya está anulada');
  const fees = await tx.fee.findMany({ where: { enrollmentId, status: { not: 'VOIDED' } } });
  for (const f of fees) await voidFee(tx, actor, f.id, `Matrícula ${e.number} anulada: ${reason}`);
  if (e.studentPaymentPlanId) await tx.studentPaymentPlan.update({ where: { id: e.studentPaymentPlanId }, data: { active: false, endDate: new Date() } });
  await tx.enrollment.update({ where: { id: e.id }, data: { status: 'ANULADA', endedAt: new Date(), endReason: reason } });

  // La matrícula anterior, si esta la había cerrado, vuelve a quedar activa
  if (e.promotedFromId) {
    const prev = await tx.enrollment.findUnique({ where: { id: e.promotedFromId } });
    if (prev && prev.endReason === `Cerrada al matricular ${e.number}`) {
      await tx.enrollment.update({ where: { id: prev.id }, data: { status: 'ACTIVA', endedAt: null, endReason: null } });
      await tx.student.update({ where: { id: e.studentId }, data: { classId: prev.classId, sectionId: prev.sectionId, organizationId: prev.organizationId, sedeId: prev.sedeId, semester: prev.semester } });
    }
  }
  if (e.applicationId) {
    await tx.application.update({ where: { id: e.applicationId }, data: { status: 'APROBADA', enrollmentId: null } });
  }
  await audit(tx, actor, {
    action: 'VOID', entityType: 'ENROLLMENT', entityId: e.id,
    summary: `Matrícula ${e.number} de ${e.student.name} ${e.student.lastName || ''} anulada (${fees.length} cobros anulados). Motivo: ${reason}`,
  });
  return { voidedFees: fees.length };
}

// ---------------------------------------------------------------------------
// Pendientes de matricular en un periodo
// ---------------------------------------------------------------------------

export async function pendingForSession(sessionId: number) {
  const session = await prisma.academicSession.findUnique({ where: { id: sessionId } });
  if (!session || !session.organizationId) throw new HttpError(404, 'Periodo no encontrado');

  const active = await prisma.enrollment.findMany({
    where: { organizationId: session.organizationId, status: 'ACTIVA' },
    include: {
      student: { select: { id: true, name: true, lastName: true, admissionNo: true, numeroIdentificacion: true, phone: true, acudienteTelefono: true } },
      class: true, section: true, session: true,
    },
    orderBy: [{ classId: 'asc' }],
  });
  const enrolledHere = new Set(
    (await prisma.enrollment.findMany({ where: { academicSessionId: sessionId, status: { not: 'ANULADA' } }, select: { studentId: true, classId: true } }))
      .map(e => e.studentId),
  );
  const minDays = 120;
  const rows: any[] = [];
  for (const e of active) {
    if (e.academicSessionId === sessionId) {
      // Paso de mitad de año: Ciclo V → Ciclo VI, cuando ya pasó buena parte del semestre
      const c = e.class as ClassLite;
      if (c.periodType !== 'SEMESTRAL' || isProgram(c)) continue;
      if ((Date.now() - e.enrolledAt.getTime()) / 86_400_000 < minDays) continue;
      const next = await nextClassInOrg(c);
      if (!next) continue;
      rows.push({ kind: 'MITAD_DE_AÑO', enrollment: e, student: e.student, next: { id: next.id, name: next.name } });
    } else if (!enrolledHere.has(e.studentId)) {
      rows.push({ kind: 'RENOVAR', enrollment: e, student: e.student });
    }
  }
  return rows;
}

/**
 * Periodo para el que se está matriculando: el último que ya empezó o empieza en los
 * próximos 45 días (a fines de diciembre ya se matricula para el año siguiente).
 */
export function currentSessionOf<T extends { id: number; startDate: Date; endDate: Date }>(sessions: T[]) {
  const horizon = Date.now() + 45 * 86_400_000;
  const started = sessions.filter(s => s.startDate.getTime() <= horizon).sort((a, b) => b.startDate.getTime() - a.startDate.getTime());
  return started[0] || [...sessions].sort((a, b) => a.startDate.getTime() - b.startDate.getTime())[0] || null;
}
