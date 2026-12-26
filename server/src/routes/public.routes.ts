import { Router, Request, Response, NextFunction } from 'express';
import { publicVerify } from '../controllers/statement.controller';
import { createLimiter } from '../utils/rateLimit';
import {
  uploadOne, getPublicOptions, postPublicApplication, postPublicStatus, postPublicDocument, postPublicWithdraw, postPublicSubmit,
} from '../controllers/application.controller';

const router = Router();

// Límite simple por IP para evitar que se intente adivinar códigos
const hits = new Map<string, { count: number; reset: number }>();
function rateLimit(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || h.reset < now) {
    hits.set(ip, { count: 1, reset: now + 60_000 });
    return next();
  }
  if (++h.count > 30) return res.status(429).json({ error: 'Demasiadas consultas. Intente en un minuto.' });
  next();
}

router.get('/verify/:code', rateLimit, publicVerify);

// ---- Inscripción en línea (sin sesión) ----
function limitBy(limiter: ReturnType<typeof createLimiter>, message: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || 'unknown';
    if (limiter.hit(ip)) {
      res.setHeader('Retry-After', String(limiter.retryAfter(ip)));
      return res.status(429).json({ error: message });
    }
    next();
  };
}
const createLimit = limitBy(createLimiter({ windowMs: 60 * 60_000, max: 5 }), 'Se registraron muchas solicitudes desde esta conexión. Intente más tarde o acérquese a la sede.');
const accessLimit = limitBy(createLimiter({ windowMs: 10 * 60_000, max: 60 }), 'Demasiadas consultas. Espere unos minutos.');
const uploadLimit = limitBy(createLimiter({ windowMs: 60 * 60_000, max: 60 }), 'Demasiados archivos en poco tiempo. Espere unos minutos.');

router.get('/inscripcion/opciones', accessLimit, getPublicOptions);
router.post('/inscripcion', createLimit, postPublicApplication);
router.post('/inscripcion/consulta', accessLimit, postPublicStatus);
// El archivo va antes que los campos de acceso: multer los lee del formulario
router.post('/inscripcion/documentos', uploadLimit, uploadOne, postPublicDocument);
router.post('/inscripcion/documentos/:id/quitar', accessLimit, postPublicWithdraw);
router.post('/inscripcion/enviar', accessLimit, postPublicSubmit);

export { router as publicRouter };
