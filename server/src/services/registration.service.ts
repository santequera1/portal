import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import prisma from '../config/database';
import { HttpError } from '../utils/httpError';
import { audit, auditNow, Actor } from './audit.service';
import { Tx, withTx } from './finance.service';
import { nextSequence, orgPrefix, verificationCode } from './sequence.service';
import { UPLOAD_DIR } from '../controllers/attachment.controller';

/**
 * Inscripción en línea.
 *  - El aspirante (o su acudiente) llena la solicitud en /inscripcion, sin crear cuenta.
 *    Recibe un número (INS-MIN-2027-00001) y un código secreto para volver a entrar.
 *  - Sube los documentos que pide la institución y envía la solicitud.
 *  - El asistente administrativo aprueba o rechaza cada documento con un motivo.
 *    Un rechazo devuelve la solicitud para corrección; el documento nuevo es otra versión.
 *  - Con todos los obligatorios aprobados, la solicitud queda APROBADA y se matricula.
 */

export const APPLICATION_STATUS = ['BORRADOR', 'ENVIADA', 'REQUIERE_CORRECCION', 'APROBADA', 'MATRICULADA', 'RECHAZADA', 'CANCELADA'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUS)[number];
export const APPLICATION_LABEL: Record<ApplicationStatus, string> = {
  BORRADOR: 'Sin enviar',
  ENVIADA: 'Por revisar',
  REQUIERE_CORRECCION: 'Requiere corrección',
  APROBADA: 'Lista para matricular',
  MATRICULADA: 'Matriculada',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada',
};

/** Una sola lista de motivos de rechazo para todos */
export const REJECTION_REASONS: Record<string, string> = {
  ILEGIBLE: 'Ilegible o borroso',
  INCOMPLETO: 'Incompleto (falta una cara o una página)',
  NO_CORRESPONDE: 'No corresponde al estudiante',
  VENCIDO: 'Vencido',
  OTRO_DOCUMENTO: 'Es otro documento',
  DATOS_NO_COINCIDEN: 'Los datos no coinciden con la inscripción',
  OTRO: 'Otro motivo',
};

export const DOC_TYPES = ['RC', 'TI', 'CC', 'CE', 'PPT', 'PAS'] as const;
const EDITABLE: ApplicationStatus[] = ['BORRADOR', 'REQUIERE_CORRECCION'];
const REVIEWABLE: ApplicationStatus[] = ['ENVIADA', 'REQUIERE_CORRECCION'];
const MAX_UPLOADS_PER_APPLICATION = 40;

const hashCode = (code: string) => crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');

export function ageOn(birth: Date, on = new Date()) {
  let age = on.getUTCFullYear() - birth.getUTCFullYear();
  const m = on.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && on.getUTCDate() < birth.getUTCDate())) age--;
  return age;
}

/** Tipo real del archivo por sus primeros bytes (no se confía en el nombre ni en lo que dice el navegador) */
export function sniffMime(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: '.pdf' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: '.png' };
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { mime: 'image/webp', ext: '.webp' };
  return null;
}

function storeFile(buf: Buffer, ext: string) {
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const now = new Date();
  const rel = path.posix.join('inscripciones', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), `${sha256}${ext}`);
  const abs = path.join(UPLOAD_DIR, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (!fs.existsSync(abs)) fs.writeFileSync(abs, buf);
  return { sha256, rel };
}

export function documentPath(storagePath: string) {
  const abs = path.resolve(UPLOAD_DIR, storagePath);
  if (!abs.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(abs)) throw new HttpError(404, 'Archivo no disponible');
  return abs;
}

async function requirementsFor(organizationId: number, isMinor: boolean) {
  const all = await prisma.documentRequirement.findMany({ where: { organizationId, active: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  return all.filter(r => r.appliesTo === 'ALL' || r.appliesTo === (isMinor ? 'MINOR' : 'ADULT'));
}

/** Último documento vigente de cada requisito (los reemplazados y retirados quedan en el historial) */
function latestByCode(docs: Array<{ requirementCode: string; status: string; version: number }>) {
  const map = new Map<string, any>();
  for (const d of docs) {
    if (d.status === 'REEMPLAZADO' || d.status === 'RETIRADO') continue;
    const cur = map.get(d.requirementCode);
    if (!cur || d.version > cur.version) map.set(d.requirementCode, d);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Público
// ---------------------------------------------------------------------------

export async function publicOptions() {
  const now = new Date();
  const orgs = await prisma.organization.findMany({ where: { registrationOpen: true }, orderBy: { id: 'asc' } });
  const out = [];
  for (const o of orgs) {
    const [sedes, classes, sessions, requirements, legal] = await Promise.all([
      prisma.sede.findMany({ where: { organizationId: o.id }, select: { id: true, name: true, address: true }, orderBy: { name: 'asc' } }),
      prisma.class.findMany({ where: { organizationId: o.id }, select: { id: true, name: true, category: true, periodType: true, totalSemesters: true }, orderBy: { order: 'asc' } }),
      prisma.academicSession.findMany({ where: { organizationId: o.id, endDate: { gte: now } }, select: { id: true, name: true, type: true, startDate: true, endDate: true }, orderBy: { startDate: 'asc' } }),
      prisma.documentRequirement.findMany({ where: { organizationId: o.id, active: true }, select: { code: true, name: true, description: true, required: true, appliesTo: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
      prisma.legalVersion.findFirst({ where: { organizationId: o.id, type: 'DATOS' }, orderBy: { id: 'desc' }, select: { id: true, version: true, title: true, text: true } }),
    ]);
    if (!legal) continue; // sin texto de autorización no se recibe nada
    out.push({ id: o.id, name: o.name, code: o.code, sedes, classes, sessions, requirements, legal });
  }
  return out;
}

export interface NewApplication {
  organizationId: number;
  sedeId?: number | null;
  classId: number;
  academicSessionId?: number | null;
  semester?: number | null;
  firstName: string;
  lastName: string;
  docType: string;
  docNumber: string;
  birthDate: string;
  gender: 'Masculino' | 'Femenino';
  phone: string;
  email?: string | null;
  address?: string | null;
  birthPlace?: string | null;
  eps?: string | null;
  guardian?: { name: string; docType: string; docNumber: string; phone: string; email?: string | null; relationship: string } | null;
  acceptance: { accepted: boolean; legalVersionId: number; name: string; docNumber: string };
}

export async function createApplication(input: NewApplication, meta: { ip?: string; userAgent?: string }, staff?: Actor) {
  const org = await prisma.organization.findUnique({ where: { id: Number(input.organizationId) } });
  if (!org || (!org.registrationOpen && !staff)) throw new HttpError(400, 'La inscripción en línea de esa institución no está abierta');
  const cls = await prisma.class.findUnique({ where: { id: Number(input.classId) } });
  if (!cls || cls.organizationId !== org.id) throw new HttpError(400, 'El grado o programa no es de esa institución');
  let sedeId: number | null = null;
  if (input.sedeId) {
    const sede = await prisma.sede.findUnique({ where: { id: Number(input.sedeId) } });
    if (!sede || sede.organizationId !== org.id) throw new HttpError(400, 'Sede invalida');
    sedeId = sede.id;
  }
  let sessionId: number | null = null;
  // El número lleva el año del periodo al que aspira (en diciembre ya se inscriben para el año siguiente)
  let year = new Date().getFullYear();
  if (input.academicSessionId) {
    const s = await prisma.academicSession.findUnique({ where: { id: Number(input.academicSessionId) } });
    if (!s || s.organizationId !== org.id) throw new HttpError(400, 'Periodo invalido');
    sessionId = s.id;
    year = s.startDate.getUTCFullYear();
  }
  const birth = new Date(String(input.birthDate).slice(0, 10) + 'T00:00:00Z');
  if (isNaN(birth.getTime())) throw new HttpError(400, 'Fecha de nacimiento invalida');
  const age = ageOn(birth);
  if (age < 3 || age > 90) throw new HttpError(400, 'Revise la fecha de nacimiento');
  const isMinor = age < 18;
  if (isMinor && !input.guardian) throw new HttpError(400, 'Para un menor de edad se necesitan los datos del acudiente');

  const legal = await prisma.legalVersion.findUnique({ where: { id: Number(input.acceptance?.legalVersionId) } });
  if (!legal || legal.organizationId !== org.id) throw new HttpError(400, 'Texto de autorización invalido');
  const latest = await prisma.legalVersion.findFirst({ where: { organizationId: org.id, type: 'DATOS' }, orderBy: { id: 'desc' } });
  if (latest && latest.id !== legal.id) throw new HttpError(409, 'El texto de autorización cambió. Recargue la página y léalo de nuevo.');
  if (!input.acceptance?.accepted) throw new HttpError(400, 'Debe aceptar la autorización de datos');
  // Por un menor autoriza su acudiente: el nombre y documento de quien acepta deben ser los del acudiente
  const signer = isMinor ? input.guardian! : { name: `${input.firstName} ${input.lastName}`, docNumber: input.docNumber };
  if (String(input.acceptance.docNumber).trim() !== String(signer.docNumber).trim()) {
    throw new HttpError(400, isMinor ? 'La autorización la firma el acudiente con su número de documento' : 'Firme la autorización con su número de documento');
  }

  const code = verificationCode(10);
  const app = await withTx(async tx => {
    const n = await nextSequence(tx as any, `INS:${orgPrefix(org.code)}:${year}`);
    const number = `INS-${orgPrefix(org.code)}-${year}-${String(n).padStart(5, '0')}`;
    const a = await tx.application.create({
      data: {
        number, accessHash: hashCode(code), organizationId: org.id, sedeId, targetClassId: cls.id, academicSessionId: sessionId,
        semester: input.semester ? Number(input.semester) : null,
        firstName: input.firstName.trim(), lastName: input.lastName.trim(), docType: input.docType, docNumber: input.docNumber.trim(),
        birthDate: birth, gender: input.gender, phone: input.phone.trim(), email: input.email?.trim() || null, isMinor,
        guardianName: input.guardian?.name.trim() || null, guardianDocType: input.guardian?.docType || null,
        guardianDoc: input.guardian?.docNumber.trim() || null, guardianPhone: input.guardian?.phone.trim() || null,
        guardianEmail: input.guardian?.email?.trim() || null, guardianRelationship: input.guardian?.relationship || null,
        data: JSON.stringify({ address: input.address || null, birthPlace: input.birthPlace || null, eps: input.eps || null }),
        source: staff ? 'SEDE' : 'WEB', createdIp: meta.ip || null,
      },
    });
    await tx.legalAcceptance.create({
      data: {
        legalVersionId: legal.id, applicationId: a.id, acceptedName: String(input.acceptance.name).trim().slice(0, 150),
        acceptedDoc: String(input.acceptance.docNumber).trim(), onBehalf: isMinor ? 'MINOR' : 'SELF',
        ip: meta.ip || null, userAgent: meta.userAgent?.slice(0, 300) || null,
      },
    });
    await audit(tx, staff || null, {
      action: 'CREATE', entityType: 'APPLICATION', entityId: a.id,
      summary: `Solicitud de inscripción ${number} (${org.name}, ${cls.name})${staff ? ' registrada en la sede' : ' desde la web'}. Autorización de datos v${legal.version} aceptada ${isMinor ? 'por el acudiente' : 'por el estudiante'} desde ${meta.ip || 'IP desconocida'}`,
    });
    return a;
  });
  return { number: app.number, code, id: app.id };
}

export async function findByAccess(number: string, code: string) {
  const app = await prisma.application.findUnique({ where: { number: String(number || '').trim().toUpperCase() } });
  const expected = app ? Buffer.from(app.accessHash, 'hex') : crypto.randomBytes(32);
  const given = Buffer.from(hashCode(String(code || '')), 'hex');
  if (!app || !crypto.timingSafeEqual(expected, given)) throw new HttpError(404, 'Número o código incorrecto');
  return app;
}

/** Lo que ve el aspirante: nada de notas internas ni datos de otros */
export async function applicantView(appId: number) {
  const app = await prisma.application.findUniqueOrThrow({
    where: { id: appId },
    include: { organization: { select: { name: true } }, documents: { orderBy: { version: 'asc' } } },
  });
  const cls = await prisma.class.findUnique({ where: { id: app.targetClassId }, select: { name: true } });
  const sede = app.sedeId ? await prisma.sede.findUnique({ where: { id: app.sedeId }, select: { name: true } }) : null;
  const reqs = await requirementsFor(app.organizationId, app.isMinor);
  const latest = latestByCode(app.documents);
  const requirements = reqs.map(r => {
    const d = latest.get(r.code);
    return {
      code: r.code, name: r.name, description: r.description, required: r.required,
      document: d ? { id: d.id, status: d.status, fileName: d.fileName, version: d.version, uploadedAt: d.createdAt, rejection: d.rejectionCode ? REJECTION_REASONS[d.rejectionCode] || d.rejectionCode : null, rejectionNote: d.rejectionNote } : null,
    };
  });
  const editable = EDITABLE.includes(app.status as ApplicationStatus);
  const missing = requirements.filter(r => r.required && (!r.document || r.document.status === 'RECHAZADO'));
  return {
    number: app.number, status: app.status, statusLabel: APPLICATION_LABEL[app.status as ApplicationStatus],
    organization: app.organization.name, className: cls?.name, sede: sede?.name || null, semester: app.semester,
    student: `${app.firstName} ${app.lastName}`, isMinor: app.isMinor,
    createdAt: app.createdAt, submittedAt: app.submittedAt,
    correctionNote: app.status === 'REQUIERE_CORRECCION' ? app.correctionNote : null,
    decisionReason: app.status === 'RECHAZADA' ? app.decisionReason : null,
    requirements, editable, canSubmit: editable && missing.length === 0, missing: missing.map(m => m.name),
  };
}

export async function uploadDocument(appId: number, requirementCode: string, file: { buffer: Buffer; originalname: string }, staff?: Actor) {
  const sniff = sniffMime(file.buffer);
  if (!sniff) throw new HttpError(400, 'Solo se reciben fotos (JPG, PNG, WEBP) o PDF');
  return withTx(async tx => {
    const app = await tx.application.findUniqueOrThrow({ where: { id: appId } });
    if (!staff && !EDITABLE.includes(app.status as ApplicationStatus)) throw new HttpError(409, 'La solicitud está en revisión: no se pueden cambiar documentos ahora');
    if (staff && ['MATRICULADA', 'RECHAZADA', 'CANCELADA'].includes(app.status)) throw new HttpError(409, 'La solicitud ya está cerrada');
    const reqs = await requirementsFor(app.organizationId, app.isMinor);
    const req = reqs.find(r => r.code === requirementCode);
    if (!req) throw new HttpError(400, 'Ese documento no se pide para esta solicitud');
    const docs = await tx.studentDocument.findMany({ where: { applicationId: app.id } });
    if (docs.length >= MAX_UPLOADS_PER_APPLICATION) throw new HttpError(429, 'Se alcanzó el máximo de archivos para esta solicitud. Comuníquese con la institución.');
    const current = latestByCode(docs).get(requirementCode);
    if (current?.status === 'APROBADO' && !staff) throw new HttpError(409, 'Ese documento ya fue aprobado');
    if (current) await tx.studentDocument.update({ where: { id: current.id }, data: { status: 'REEMPLAZADO' } });
    // Si la sede cambia un documento de una solicitud ya aprobada, vuelve a revisión
    if (staff && app.status === 'APROBADA') await tx.application.update({ where: { id: app.id }, data: { status: 'ENVIADA' } });
    const version = Math.max(0, ...docs.filter(d => d.requirementCode === requirementCode).map(d => d.version)) + 1;
    const { sha256, rel } = storeFile(file.buffer, sniff.ext);
    const doc = await tx.studentDocument.create({
      data: {
        applicationId: app.id, studentId: app.studentId, requirementCode, requirementName: req.name, version,
        fileName: (file.originalname || `documento${sniff.ext}`).replace(/[^\w.\- áéíóúñÁÉÍÓÚÑ]/g, '_').slice(0, 120),
        mimeType: sniff.mime, size: file.buffer.length, sha256, storagePath: rel, uploadedById: staff?.id ?? null,
      },
    });
    await audit(tx, staff || null, {
      action: 'UPLOAD', entityType: 'APPLICATION', entityId: app.id,
      summary: `${app.number}: ${req.name} versión ${version}${staff ? ' (subido en la sede)' : ''}`,
    });
    return doc;
  });
}

export async function withdrawDocument(appId: number, docId: number) {
  return withTx(async tx => {
    const app = await tx.application.findUniqueOrThrow({ where: { id: appId } });
    if (!EDITABLE.includes(app.status as ApplicationStatus)) throw new HttpError(409, 'La solicitud está en revisión');
    const upd = await tx.studentDocument.updateMany({ where: { id: docId, applicationId: appId, status: 'EN_REVISION' }, data: { status: 'RETIRADO' } });
    if (!upd.count) throw new HttpError(409, 'Ese documento no se puede quitar');
    await audit(tx, null, { action: 'UPDATE', entityType: 'APPLICATION', entityId: appId, summary: `${app.number}: el aspirante quitó un documento` });
  });
}

export async function submitApplication(appId: number) {
  const view = await applicantView(appId);
  if (!view.editable) throw new HttpError(409, 'La solicitud ya fue enviada');
  if (!view.canSubmit) throw new HttpError(400, `Faltan documentos: ${view.missing.join(', ')}`);
  return withTx(async tx => {
    const upd = await tx.application.updateMany({
      where: { id: appId, status: { in: EDITABLE } },
      data: { status: 'ENVIADA', submittedAt: new Date(), correctionNote: null },
    });
    if (!upd.count) throw new HttpError(409, 'La solicitud ya fue enviada');
    await audit(tx, null, { action: 'SUBMIT', entityType: 'APPLICATION', entityId: appId, summary: `${view.number}: enviada a revisión` });
  });
}

// ---------------------------------------------------------------------------
// Personal (asistente administrativo)
// ---------------------------------------------------------------------------

export async function listApplications(filters: { status?: string; organizationId?: number; q?: string }) {
  const where: any = {};
  if (filters.status) where.status = filters.status;
  if (filters.organizationId) where.organizationId = filters.organizationId;
  if (filters.q) where.OR = [{ firstName: { contains: filters.q } }, { lastName: { contains: filters.q } }, { docNumber: { contains: filters.q } }, { number: { contains: filters.q } }];
  const base: any = filters.organizationId ? { organizationId: filters.organizationId } : {};
  const [apps, counts] = await Promise.all([
    prisma.application.findMany({
      where, include: { organization: { select: { name: true } }, documents: { select: { requirementCode: true, status: true, version: true } } },
      orderBy: [{ submittedAt: 'asc' }, { createdAt: 'asc' }], take: 300,
    }),
    prisma.application.groupBy({ by: ['status'], where: base, _count: true }),
  ]);
  const classIds = [...new Set(apps.map(a => a.targetClassId))];
  const classes = new Map((await prisma.class.findMany({ where: { id: { in: classIds } }, select: { id: true, name: true } })).map(c => [c.id, c.name]));
  const docNumbers = [...new Set(apps.map(a => a.docNumber))];
  const students = await prisma.student.findMany({ where: { numeroIdentificacion: { in: docNumbers } }, select: { id: true, numeroIdentificacion: true, admissionNo: true } });
  const dupCount = new Map<string, number>();
  for (const a of await prisma.application.findMany({ where: { docNumber: { in: docNumbers }, status: { notIn: ['RECHAZADA', 'CANCELADA'] } }, select: { docNumber: true } })) {
    dupCount.set(a.docNumber, (dupCount.get(a.docNumber) || 0) + 1);
  }
  return {
    counts: Object.fromEntries(counts.map(c => [c.status, c._count])),
    applications: apps.map(a => {
      const latest = latestByCode(a.documents);
      const docs = [...latest.values()];
      const { accessHash: _h, documents: _d, data: _x, ...rest } = a;
      return {
        ...rest, className: classes.get(a.targetClassId) || null,
        docs: { total: docs.length, pending: docs.filter(d => d.status === 'EN_REVISION').length, approved: docs.filter(d => d.status === 'APROBADO').length, rejected: docs.filter(d => d.status === 'RECHAZADO').length },
        existingStudent: students.find(s => s.numeroIdentificacion === a.docNumber) || null,
        possibleDuplicate: (dupCount.get(a.docNumber) || 0) > 1,
      };
    }),
  };
}

export async function getApplicationDetail(id: number) {
  const app = await prisma.application.findUnique({
    where: { id },
    include: { organization: { select: { id: true, name: true, code: true } }, documents: { orderBy: [{ requirementCode: 'asc' }, { version: 'desc' }] }, acceptances: { include: { legalVersion: { select: { version: true, title: true } } } } },
  });
  if (!app) throw new HttpError(404, 'Solicitud no encontrada');
  const [cls, sede, session, reqs, existingStudent, others, history] = await Promise.all([
    prisma.class.findUnique({ where: { id: app.targetClassId }, select: { id: true, name: true, category: true, periodType: true, totalSemesters: true } }),
    app.sedeId ? prisma.sede.findUnique({ where: { id: app.sedeId }, select: { id: true, name: true } }) : null,
    app.academicSessionId ? prisma.academicSession.findUnique({ where: { id: app.academicSessionId }, select: { id: true, name: true } }) : null,
    requirementsFor(app.organizationId, app.isMinor),
    prisma.student.findFirst({ where: { numeroIdentificacion: app.docNumber }, select: { id: true, name: true, lastName: true, admissionNo: true, classId: true } }),
    prisma.application.findMany({ where: { docNumber: app.docNumber, id: { not: app.id } }, select: { id: true, number: true, status: true, createdAt: true } }),
    prisma.auditLog.findMany({ where: { entityType: 'APPLICATION', entityId: app.id }, orderBy: { id: 'asc' }, select: { id: true, createdAt: true, userName: true, action: true, summary: true } }),
  ]);
  const latest = latestByCode(app.documents);
  const { accessHash: _h, ...rest } = app;
  let extra: Record<string, any> = {};
  try { extra = JSON.parse(app.data || '{}'); } catch { /* */ }
  return {
    ...rest, data: extra, className: cls?.name, targetClass: cls, sede, session,
    requirements: reqs.map(r => ({ code: r.code, name: r.name, description: r.description, required: r.required, current: latest.get(r.code) || null })),
    existingStudent, otherApplications: others, history,
  };
}

async function refreshStatusAfterReview(tx: Tx, appId: number, actor: Actor) {
  const app = await tx.application.findUniqueOrThrow({ where: { id: appId }, include: { documents: true } });
  const reqs = (await tx.documentRequirement.findMany({ where: { organizationId: app.organizationId, active: true } }))
    .filter(r => r.appliesTo === 'ALL' || r.appliesTo === (app.isMinor ? 'MINOR' : 'ADULT'));
  const latest = latestByCode(app.documents);
  const anyRejected = [...latest.values()].some(d => d.status === 'RECHAZADO');
  const allRequiredApproved = reqs.filter(r => r.required).every(r => latest.get(r.code)?.status === 'APROBADO');
  let next: ApplicationStatus | null = null;
  if (anyRejected && app.status === 'ENVIADA') next = 'REQUIERE_CORRECCION';
  else if (!anyRejected && allRequiredApproved && app.status === 'ENVIADA') next = 'APROBADA';
  if (next) {
    await tx.application.update({ where: { id: appId }, data: { status: next, reviewerId: actor.id, ...(next === 'APROBADA' ? { decidedAt: new Date() } : {}) } });
    await audit(tx, actor, { action: 'UPDATE', entityType: 'APPLICATION', entityId: appId, summary: `${app.number}: ${APPLICATION_LABEL[next].toLowerCase()}` });
  }
  return next;
}

export async function reviewDocument(actor: Actor, docId: number, decision: 'APPROVE' | 'REJECT', rejectionCode?: string, note?: string) {
  if (decision === 'REJECT') {
    if (!rejectionCode || !REJECTION_REASONS[rejectionCode]) throw new HttpError(400, 'Elija el motivo del rechazo');
    if (rejectionCode === 'OTRO' && (!note || note.trim().length < 5)) throw new HttpError(400, 'Escriba la observación');
  }
  return withTx(async tx => {
    const doc = await tx.studentDocument.findUnique({ where: { id: docId } });
    if (!doc || !doc.applicationId) throw new HttpError(404, 'Documento no encontrado');
    const app = await tx.application.findUniqueOrThrow({ where: { id: doc.applicationId } });
    if (!REVIEWABLE.includes(app.status as ApplicationStatus)) throw new HttpError(409, `La solicitud está "${APPLICATION_LABEL[app.status as ApplicationStatus]}": no se revisan documentos ahora`);
    // Si otra persona lo revisó primero, no se pisa su decisión
    const upd = await tx.studentDocument.updateMany({
      where: { id: docId, status: 'EN_REVISION' },
      data: decision === 'APPROVE'
        ? { status: 'APROBADO', reviewedById: actor.id, reviewedAt: new Date(), rejectionCode: null, rejectionNote: null }
        : { status: 'RECHAZADO', reviewedById: actor.id, reviewedAt: new Date(), rejectionCode, rejectionNote: note?.trim() || null },
    });
    if (!upd.count) throw new HttpError(409, 'Otra persona ya revisó este documento');
    await audit(tx, actor, {
      action: decision === 'APPROVE' ? 'APPROVE' : 'REJECT', entityType: 'APPLICATION', entityId: app.id,
      summary: `${app.number}: ${doc.requirementName} v${doc.version} ${decision === 'APPROVE' ? 'aprobado' : `rechazado (${REJECTION_REASONS[rejectionCode!]}${note ? `: ${note.trim()}` : ''})`}`,
    });
    const status = await refreshStatusAfterReview(tx, app.id, actor);
    return { applicationStatus: status || app.status };
  });
}

export async function requestCorrection(actor: Actor, id: number, note: string) {
  if (!note || note.trim().length < 5) throw new HttpError(400, 'Escriba qué debe corregir');
  return withTx(async tx => {
    const app = await tx.application.findUnique({ where: { id } });
    if (!app) throw new HttpError(404, 'Solicitud no encontrada');
    if (!['ENVIADA', 'APROBADA', 'REQUIERE_CORRECCION'].includes(app.status)) throw new HttpError(409, 'La solicitud no está en revisión');
    await tx.application.update({ where: { id }, data: { status: 'REQUIERE_CORRECCION', correctionNote: note.trim(), reviewerId: actor.id } });
    await audit(tx, actor, { action: 'UPDATE', entityType: 'APPLICATION', entityId: id, summary: `${app.number}: devuelta para corrección. ${note.trim()}` });
  });
}

export async function rejectApplication(actor: Actor, id: number, reason: string) {
  if (!reason || reason.trim().length < 5) throw new HttpError(400, 'Explique el motivo');
  return withTx(async tx => {
    const app = await tx.application.findUnique({ where: { id } });
    if (!app) throw new HttpError(404, 'Solicitud no encontrada');
    if (['MATRICULADA', 'RECHAZADA', 'CANCELADA'].includes(app.status)) throw new HttpError(409, 'La solicitud ya está cerrada');
    await tx.application.update({ where: { id }, data: { status: 'RECHAZADA', decisionReason: reason.trim(), decidedAt: new Date(), reviewerId: actor.id } });
    await audit(tx, actor, { action: 'REJECT', entityType: 'APPLICATION', entityId: id, summary: `${app.number}: solicitud rechazada. ${reason.trim()}` });
  });
}

// ---------------------------------------------------------------------------
// Configuración (administración)
// ---------------------------------------------------------------------------

export async function registrationConfig() {
  const orgs = await prisma.organization.findMany({ orderBy: { id: 'asc' } });
  const out = [];
  for (const o of orgs) {
    out.push({
      id: o.id, name: o.name, code: o.code, registrationOpen: o.registrationOpen,
      requirements: await prisma.documentRequirement.findMany({ where: { organizationId: o.id }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
      legal: await prisma.legalVersion.findFirst({ where: { organizationId: o.id, type: 'DATOS' }, orderBy: { id: 'desc' } }),
    });
  }
  return out;
}

export async function setRegistrationOpen(actor: Actor, organizationId: number, open: boolean) {
  const org = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!org) throw new HttpError(404, 'Institución no encontrada');
  if (open) {
    const [legal, reqs] = await Promise.all([
      prisma.legalVersion.findFirst({ where: { organizationId, type: 'DATOS' } }),
      prisma.documentRequirement.count({ where: { organizationId, active: true } }),
    ]);
    if (!legal) throw new HttpError(400, 'Falta el texto de autorización de datos');
    if (!reqs) throw new HttpError(400, 'Configure al menos un documento');
  }
  await prisma.organization.update({ where: { id: organizationId }, data: { registrationOpen: open } });
  await auditNow(actor, { action: 'CONFIG', entityType: 'ORGANIZATION', entityId: organizationId, summary: `Inscripción en línea de ${org.name}: ${open ? 'ABIERTA' : 'cerrada'}` });
}

export async function saveRequirement(actor: Actor, data: { id?: number; organizationId: number; code?: string; name: string; description?: string | null; required: boolean; appliesTo: string; sortOrder?: number; active?: boolean }) {
  if (!['ALL', 'MINOR', 'ADULT'].includes(data.appliesTo)) throw new HttpError(400, 'Aplica a: ALL, MINOR o ADULT');
  if (!data.name || data.name.trim().length < 3) throw new HttpError(400, 'Nombre del documento requerido');
  const before = data.id ? await prisma.documentRequirement.findUnique({ where: { id: data.id } }) : null;
  if (data.id && !before) throw new HttpError(404, 'Documento no encontrado');
  const code = before?.code || (data.code || data.name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
  const saved = before
    ? await prisma.documentRequirement.update({ where: { id: before.id }, data: { name: data.name.trim(), description: data.description?.trim() || null, required: !!data.required, appliesTo: data.appliesTo, sortOrder: data.sortOrder ?? before.sortOrder, active: data.active ?? before.active } })
    : await prisma.documentRequirement.create({ data: { organizationId: Number(data.organizationId), code, name: data.name.trim(), description: data.description?.trim() || null, required: !!data.required, appliesTo: data.appliesTo, sortOrder: data.sortOrder ?? 99 } });
  await auditNow(actor, { action: before ? 'UPDATE' : 'CREATE', entityType: 'DOC_REQUIREMENT', entityId: saved.id, summary: `Documento exigido "${saved.name}" (${saved.required ? 'obligatorio' : 'opcional'}, ${saved.appliesTo}, ${saved.active ? 'activo' : 'inactivo'})`, before, after: saved });
  return saved;
}

export async function newLegalVersion(actor: Actor, organizationId: number, title: string, text: string) {
  if (!text || text.trim().length < 100) throw new HttpError(400, 'El texto es muy corto');
  const last = await prisma.legalVersion.findFirst({ where: { organizationId, type: 'DATOS' }, orderBy: { id: 'desc' } });
  const [maj, min] = (last?.version || '0.9').split('.').map(Number);
  const version = `${maj}.${(min || 0) + 1}`;
  const v = await prisma.legalVersion.create({ data: { organizationId, type: 'DATOS', version, title: title.trim() || 'Autorización para el tratamiento de datos personales', text: text.trim(), createdById: actor.id } });
  await auditNow(actor, { action: 'CREATE', entityType: 'LEGAL_VERSION', entityId: v.id, summary: `Nueva versión ${version} de la autorización de datos (institución #${organizationId})` });
  return v;
}
