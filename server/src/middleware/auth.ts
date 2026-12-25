import { Response, NextFunction } from 'express';
import { verifyToken } from '../utils/jwt';
import { AuthRequest } from '../types';
import prisma from '../config/database';
import { PERM } from '../config/permissions';
import type { Actor } from '../services/audit.service';

/**
 * Verifica el token Y consulta el usuario en la base de datos en cada petición:
 * un usuario desactivado (p. ej. un cajero retirado) pierde acceso de inmediato,
 * y un cambio de rol aplica sin esperar a que el token expire.
 */
export async function authenticate(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token de autenticacion requerido' });
  }

  const token = authHeader.replace('Bearer ', '');
  let decoded;
  try {
    decoded = verifyToken(token);
  } catch {
    return res.status(401).json({ error: 'Token invalido o expirado' });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: { id: true, email: true, role: true, name: true, active: true },
    });
    if (!user || !user.active) {
      return res.status(401).json({ error: 'Usuario inactivo o inexistente' });
    }
    req.user = { id: user.id, email: user.email, role: user.role, name: user.name };
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'No tienes permisos para esta accion' });
    }
    next();
  };
}

export function requirePerm(perm: keyof typeof PERM) {
  return requireRole(...PERM[perm]);
}

/** Usuario actual en el formato que usa la bitácora */
export function actorOf(req: AuthRequest): Actor {
  return {
    id: req.user!.id,
    name: req.user!.name,
    role: req.user!.role,
    ip: (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket?.remoteAddress,
  };
}
