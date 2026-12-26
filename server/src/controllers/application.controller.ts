import fs from 'fs';
import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { actorOf } from '../middleware/auth';
import { HttpError, sendError, toInt } from '../utils/httpError';
import { createApplicationSchema, accessSchema } from '../schemas/enrollment.schema';
import {
  publicOptions, createApplication, findByAccess, applicantView, uploadDocument, withdrawDocument, submitApplication,
  listApplications, getApplicationDetail, reviewDocument, requestCorrection, rejectApplication,
  registrationConfig, setRegistrationOpen, saveRequirement, newLegalVersion, documentPath, REJECTION_REASONS,
} from '../services/registration.service';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 10, fieldSize: 1024 } }).single('file');

/** Multer con mensajes en español */
export function uploadOne(req: Request, res: Response, next: NextFunction) {
  upload(req, res, (err: any) => {
    if (!err) return next();
    res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'El archivo supera 8 MB' : 'Archivo invalido' });
  });
}

/** Primer mensaje de error de zod, para mostrárselo a una familia sin jerga */
function firstIssue(error: any) {
  const issue = error?.issues?.[0];
  return issue?.message && issue.message !== 'Required' ? issue.message : 'Revise los datos del formulario';
}

// ---------------------------------------------------------------- Público

export async function getPublicOptions(_req: Request, res: Response) {
  try {
    res.json({ organizations: await publicOptions(), docTypes: ['RC', 'TI', 'CC', 'CE', 'PPT', 'PAS'] });
  } catch (error) {
    sendError(res, error, 'Error al cargar la inscripción');
  }
}

export async function postPublicApplication(req: Request, res: Response) {
  try {
    const parsed = createApplicationSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: firstIssue(parsed.error) });
    if (parsed.data.website) return res.status(400).json({ error: 'Revise los datos del formulario' });
    const r = await createApplication(parsed.data as any, { ip: req.ip, userAgent: String(req.headers['user-agent'] || '') });
    res.status(201).json({ number: r.number, code: r.code });
  } catch (error) {
    sendError(res, error, 'No se pudo registrar la solicitud');
  }
}

async function accessFrom(req: Request) {
  const parsed = accessSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(404, 'Número o código incorrecto');
  return findByAccess(parsed.data.number, parsed.data.code);
}

export async function postPublicStatus(req: Request, res: Response) {
  try {
    const app = await accessFrom(req);
    res.json(await applicantView(app.id));
  } catch (error) {
    sendError(res, error, 'Error al consultar la solicitud');
  }
}

export async function postPublicDocument(req: Request, res: Response) {
  try {
    const app = await accessFrom(req);
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) throw new HttpError(400, 'Adjunte el archivo');
    await uploadDocument(app.id, String(req.body.requirementCode || ''), file);
    res.status(201).json(await applicantView(app.id));
  } catch (error) {
    sendError(res, error, 'No se pudo subir el documento');
  }
}

export async function postPublicWithdraw(req: Request, res: Response) {
  try {
    const app = await accessFrom(req);
    await withdrawDocument(app.id, toInt(req.params.id));
    res.json(await applicantView(app.id));
  } catch (error) {
    sendError(res, error, 'No se pudo quitar el documento');
  }
}

export async function postPublicSubmit(req: Request, res: Response) {
  try {
    const app = await accessFrom(req);
    await submitApplication(app.id);
    res.json(await applicantView(app.id));
  } catch (error) {
    sendError(res, error, 'No se pudo enviar la solicitud');
  }
}

// ---------------------------------------------------------------- Personal

export async function getApplications(req: AuthRequest, res: Response) {
  try {
    res.json(await listApplications({
      status: req.query.status ? String(req.query.status) : undefined,
      organizationId: req.query.organizationId ? toInt(req.query.organizationId) : undefined,
      q: req.query.q ? String(req.query.q).trim() : undefined,
    }));
  } catch (error) {
    sendError(res, error, 'Error al listar solicitudes');
  }
}

export async function getPendingCount(_req: AuthRequest, res: Response) {
  try {
    res.json({ pending: await prisma.application.count({ where: { status: 'ENVIADA' } }) });
  } catch (error) {
    sendError(res, error, 'Error');
  }
}

export async function getApplication(req: AuthRequest, res: Response) {
  try {
    res.json({ ...(await getApplicationDetail(toInt(req.params.id))), rejectionReasons: REJECTION_REASONS });
  } catch (error) {
    sendError(res, error, 'Error al obtener la solicitud');
  }
}

export async function getDocumentFile(req: AuthRequest, res: Response) {
  try {
    const doc = await prisma.studentDocument.findUnique({ where: { id: toInt(req.params.docId) } });
    if (!doc) throw new HttpError(404, 'Documento no encontrado');
    const abs = documentPath(doc.storagePath);
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.fileName)}"`);
    fs.createReadStream(abs).pipe(res);
  } catch (error) {
    sendError(res, error, 'Error al abrir el documento');
  }
}

export async function postReviewDocument(req: AuthRequest, res: Response) {
  try {
    const decision = req.path.endsWith('/approve') ? 'APPROVE' : 'REJECT';
    res.json(await reviewDocument(actorOf(req), toInt(req.params.docId), decision, req.body?.code, req.body?.note));
  } catch (error) {
    sendError(res, error, 'Error al revisar el documento');
  }
}

export async function postCorrection(req: AuthRequest, res: Response) {
  try {
    await requestCorrection(actorOf(req), toInt(req.params.id), String(req.body.note || ''));
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, 'Error al devolver la solicitud');
  }
}

export async function postRejectApplication(req: AuthRequest, res: Response) {
  try {
    await rejectApplication(actorOf(req), toInt(req.params.id), String(req.body.reason || ''));
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, 'Error al rechazar la solicitud');
  }
}

/** Documentos del expediente de un estudiante (los que llegaron con su inscripción) */
export async function getStudentDocuments(req: AuthRequest, res: Response) {
  try {
    res.json(await prisma.studentDocument.findMany({
      where: { studentId: toInt(req.params.studentId), status: { in: ['APROBADO', 'EN_REVISION', 'RECHAZADO'] } },
      select: { id: true, requirementCode: true, requirementName: true, version: true, status: true, fileName: true, mimeType: true, size: true, createdAt: true, reviewedAt: true },
      orderBy: [{ requirementName: 'asc' }, { version: 'desc' }],
    }));
  } catch (error) {
    sendError(res, error, 'Error al obtener documentos');
  }
}

/** La sede sube un documento que la familia trajo en papel (escaneado o foto) */
export async function postStaffDocument(req: AuthRequest, res: Response) {
  try {
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) throw new HttpError(400, 'Adjunte el archivo');
    const doc = await uploadDocument(toInt(req.params.id), String(req.body.requirementCode || ''), file, actorOf(req));
    res.status(201).json(doc);
  } catch (error) {
    sendError(res, error, 'No se pudo subir el documento');
  }
}

export async function postStaffSubmit(req: AuthRequest, res: Response) {
  try {
    await submitApplication(toInt(req.params.id));
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error, 'No se pudo enviar la solicitud');
  }
}

export async function getRegistrationConfig(_req: AuthRequest, res: Response) {
  try {
    res.json(await registrationConfig());
  } catch (error) {
    sendError(res, error, 'Error al cargar la configuración');
  }
}

export async function putRegistrationOpen(req: AuthRequest, res: Response) {
  try {
    await setRegistrationOpen(actorOf(req), toInt(req.body.organizationId), !!req.body.open);
    res.json(await registrationConfig());
  } catch (error) {
    sendError(res, error, 'Error al cambiar la inscripción');
  }
}

export async function postRequirement(req: AuthRequest, res: Response) {
  try {
    res.json(await saveRequirement(actorOf(req), req.body));
  } catch (error) {
    sendError(res, error, 'Error al guardar el documento');
  }
}

export async function postLegalVersion(req: AuthRequest, res: Response) {
  try {
    res.status(201).json(await newLegalVersion(actorOf(req), toInt(req.body.organizationId), String(req.body.title || ''), String(req.body.text || '')));
  } catch (error) {
    sendError(res, error, 'Error al guardar el texto');
  }
}
