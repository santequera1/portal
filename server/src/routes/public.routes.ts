import { Router, Request, Response, NextFunction } from 'express';
import { publicVerify } from '../controllers/statement.controller';

const router = Router();

// Límite simple por IP para evitar que se intente adivinar códigos
const hits = new Map<string, { count: number; reset: number }>();
function rateLimit(req: Request, res: Response, next: NextFunction) {
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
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

export { router as publicRouter };
