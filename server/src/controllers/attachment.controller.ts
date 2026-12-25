import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Response } from 'express';
import multer from 'multer';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { HttpError, sendError, toInt } from '../utils/httpError';
import { actorOf } from '../middleware/auth';
import { audit } from '../services/audit.service';
import { withTx } from '../services/finance.service';

export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads'));

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];
const ENTITY_TYPES = ['PAYMENT', 'CLAIM', 'TRANSACTION', 'APPROVAL', 'CASH_SESSION'];

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.includes(file.mimetype)) cb(null, true);
    else cb(new HttpError(400, 'Solo se permiten imagenes (JPG, PNG, WEBP, HEIC) o PDF'));
  },
}).single('file');

/**
 * POST /attachments (multipart: file, entityType, entityId?)
 * entityId puede omitirse (0) para subir el soporte ANTES de crear el pago/reclamo;
 * luego se vincula al crearlo.
 * Si la misma imagen ya se usó como soporte de otro registro, se avisa (posible fraude).
 */
export async function uploadAttachment(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) throw new HttpError(400, 'Archivo requerido');
    const entityType = String(req.body.entityType || '');
    if (!ENTITY_TYPES.includes(entityType)) throw new HttpError(400, 'Tipo de entidad invalido');
    const entityId = req.body.entityId ? toInt(req.body.entityId, 'entityId') : 0;

    const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const duplicates = await prisma.attachment.findMany({
      where: { sha256, entityId: { not: 0 } },
      select: { id: true, entityType: true, entityId: true, createdAt: true },
    });

    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '') || '';
    const now = new Date();
    const rel = path.posix.join(String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), `${sha256}${ext}`);
    const abs = path.join(UPLOAD_DIR, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    if (!fs.existsSync(abs)) fs.writeFileSync(abs, file.buffer);

    const att = await withTx(async tx => {
      const a = await tx.attachment.create({
        data: {
          entityType,
          entityId,
          fileName: file.originalname.slice(0, 200),
          mimeType: file.mimetype,
          size: file.size,
          sha256,
          storagePath: rel,
          uploadedById: actor.id,
        },
      });
      await audit(tx, actor, {
        action: 'UPLOAD', entityType: 'ATTACHMENT', entityId: a.id,
        summary: `Soporte "${a.fileName}" para ${entityType}${entityId ? ' #' + entityId : ''}${duplicates.length ? ` [ALERTA: archivo identico ya usado en ${duplicates.map(d => `${d.entityType} #${d.entityId}`).join(', ')}]` : ''}`,
      });
      return a;
    });

    res.status(201).json({
      ...att,
      duplicateWarning: duplicates.length
        ? `Este mismo archivo ya fue usado como soporte en: ${duplicates.map(d => `${d.entityType} #${d.entityId}`).join(', ')}. Verifique que no sea un comprobante reutilizado.`
        : null,
    });
  } catch (error) {
    sendError(res, error, 'Error al subir archivo');
  }
}

export async function listAttachments(req: AuthRequest, res: Response) {
  try {
    const entityType = String(req.query.entityType || '');
    const entityId = toInt(req.query.entityId, 'entityId');
    res.json(await prisma.attachment.findMany({ where: { entityType, entityId }, orderBy: { createdAt: 'asc' } }));
  } catch (error) {
    sendError(res, error, 'Error al listar archivos');
  }
}

export async function downloadAttachment(req: AuthRequest, res: Response) {
  try {
    const a = await prisma.attachment.findUnique({ where: { id: toInt(req.params.id) } });
    if (!a) throw new HttpError(404, 'Archivo no encontrado');
    const abs = path.join(UPLOAD_DIR, a.storagePath);
    if (!abs.startsWith(UPLOAD_DIR) || !fs.existsSync(abs)) throw new HttpError(404, 'Archivo no disponible');
    res.setHeader('Content-Type', a.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(a.fileName)}"`);
    fs.createReadStream(abs).pipe(res);
  } catch (error) {
    sendError(res, error, 'Error al descargar archivo');
  }
}
