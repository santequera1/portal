import { Response } from 'express';
import prisma from '../config/database';
import { hashPassword, comparePassword } from '../utils/password';
import { signToken } from '../utils/jwt';
import { AuthRequest } from '../types';
import { audit, auditNow } from '../services/audit.service';
import { actorOf } from '../middleware/auth';
import { createLimiter } from '../utils/rateLimit';

// Intentos fallidos de ingreso: por cuenta y por IP, en ventanas de 15 minutos
const failedByAccount = createLimiter({ windowMs: 15 * 60_000, max: 10 });
const failedByIp = createLimiter({ windowMs: 15 * 60_000, max: 20 });
export const MIN_PASSWORD = 8;

export async function login(req: AuthRequest, res: Response) {
  try {
    const { email, password } = req.body;
    const ip = req.ip || 'desconocida';
    const accountKey = String(email).trim().toLowerCase();

    if (failedByAccount.blocked(accountKey) || failedByIp.blocked(ip)) {
      const wait = Math.max(failedByAccount.retryAfter(accountKey), failedByIp.retryAfter(ip));
      await auditNow(null, { action: 'LOGIN_BLOCKED', entityType: 'USER', entityId: null, summary: `Ingreso bloqueado por demasiados intentos: ${email} desde ${ip}` }).catch(() => {});
      res.setHeader('Retry-After', String(wait));
      return res.status(429).json({ error: `Demasiados intentos fallidos. Intente de nuevo en ${Math.ceil(wait / 60)} minutos.` });
    }
    const failed = () => { failedByAccount.hit(accountKey); failedByIp.hit(ip); };

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.active) {
      failed();
      await auditNow(null, { action: 'LOGIN_FAILED', entityType: 'USER', entityId: user?.id ?? null, summary: `Intento de ingreso fallido: ${email}${user && !user.active ? ' (usuario inactivo)' : ''} desde ${ip}` }).catch(() => {});
      return res.status(401).json({ error: 'Credenciales invalidas' });
    }

    const valid = await comparePassword(password, user.password);
    if (!valid) {
      failed();
      await auditNow(null, { action: 'LOGIN_FAILED', entityType: 'USER', entityId: user.id, summary: `Contrasena incorrecta para ${email} desde ${ip}` }).catch(() => {});
      return res.status(401).json({ error: 'Credenciales invalidas' });
    }
    failedByAccount.reset(accountKey);
    await auditNow({ id: user.id, name: user.name, role: user.role, ip }, { action: 'LOGIN', entityType: 'USER', entityId: user.id, summary: `Ingreso de ${user.name} (${user.role})` }).catch(() => {});

    const token = signToken({ id: user.id, email: user.email, role: user.role, name: user.name });

    res.json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role, phone: user.phone, address: user.address, cargo: user.cargo, avatar: user.avatar },
    });
  } catch (error) {
    res.status(500).json({ error: 'Error al iniciar sesion' });
  }
}

export async function register(req: AuthRequest, res: Response) {
  try {
    const { email, password, name, role, phone, address, cargo } = req.body;

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return res.status(400).json({ error: 'El email ya esta registrado' });
    }

    if (req.user!.role !== 'SUPER_ADMIN' && (role === 'SUPER_ADMIN' || role === 'ADMIN')) {
      return res.status(403).json({ error: 'Solo el super administrador puede crear administradores' });
    }

    const hashed = await hashPassword(password);
    const user = await prisma.user.create({
      data: { email, password: hashed, name, role, phone, address, cargo },
      select: { id: true, email: true, name: true, role: true, phone: true, address: true, cargo: true, active: true },
    });
    await auditNow(actorOf(req), { action: 'CREATE', entityType: 'USER', entityId: user.id, summary: `Usuario creado: ${email} con rol ${role}` });

    res.status(201).json(user);
  } catch (error) {
    res.status(500).json({ error: 'Error al registrar usuario' });
  }
}

export async function me(req: AuthRequest, res: Response) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { id: true, email: true, name: true, role: true, phone: true, address: true, cargo: true, avatar: true, active: true },
    });

    if (!user || !user.active) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    res.json(user);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener usuario' });
  }
}

export async function getUsers(req: AuthRequest, res: Response) {
  try {
    const users = await prisma.user.findMany({
      select: { id: true, email: true, name: true, role: true, phone: true, address: true, cargo: true, active: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json(users);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener usuarios' });
  }
}

export async function updateUser(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const id = parseInt(req.params.id);
    const { name, role, phone, address, cargo, active, password } = req.body;

    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) return res.status(404).json({ error: 'Usuario no encontrado' });

    // Reglas para evitar escalamiento de privilegios
    const isSuper = actor.role === 'SUPER_ADMIN';
    if (id === actor.id && ((role && role !== target.role) || active === false)) {
      return res.status(403).json({ error: 'No puede cambiar su propio rol ni desactivarse' });
    }
    if (!isSuper && (target.role === 'SUPER_ADMIN' || role === 'SUPER_ADMIN' || role === 'ADMIN' || target.role === 'ADMIN')) {
      return res.status(403).json({ error: 'Solo el super administrador puede gestionar administradores' });
    }

    const data: any = { name, role, phone, address, cargo, active };
    if (password) {
      if (String(password).length < MIN_PASSWORD) {
        return res.status(400).json({ error: `La contrasena debe tener minimo ${MIN_PASSWORD} caracteres` });
      }
      data.password = await hashPassword(password);
    }

    const user = await prisma.$transaction(async tx => {
      const u = await tx.user.update({
        where: { id },
        data,
        select: { id: true, email: true, name: true, role: true, phone: true, address: true, cargo: true, active: true },
      });
      const changes: string[] = [];
      if (role && role !== target.role) changes.push(`rol ${target.role} -> ${role}`);
      if (active !== undefined && active !== target.active) changes.push(active ? 'activado' : 'DESACTIVADO');
      if (password) changes.push('contrasena cambiada');
      await audit(tx, actor, {
        action: 'UPDATE', entityType: 'USER', entityId: id,
        summary: `Usuario ${target.email} modificado${changes.length ? ': ' + changes.join(', ') : ''}`,
        before: { role: target.role, active: target.active, name: target.name },
        after: { role: u.role, active: u.active, name: u.name },
      });
      return u;
    });

    res.json(user);
  } catch (error) {
    res.status(500).json({ error: 'Error al actualizar usuario' });
  }
}

export async function updateProfile(req: AuthRequest, res: Response) {
  try {
    const userId = req.user!.id;
    const { name, phone, address, cargo } = req.body;

    const user = await prisma.user.update({
      where: { id: userId },
      data: { name, phone, address, cargo },
      select: { id: true, email: true, name: true, role: true, phone: true, address: true, cargo: true, avatar: true, active: true },
    });

    res.json(user);
  } catch (error) {
    res.status(500).json({ error: 'Error al actualizar perfil' });
  }
}

export async function changePassword(req: AuthRequest, res: Response) {
  try {
    const userId = req.user!.id;
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword || String(newPassword).length < MIN_PASSWORD) {
      return res.status(400).json({ error: `Contrasena actual y nueva (min ${MIN_PASSWORD} caracteres) son requeridas` });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    const valid = await comparePassword(currentPassword, user.password);
    if (!valid) {
      return res.status(400).json({ error: 'Contrasena actual incorrecta' });
    }

    const hashed = await hashPassword(newPassword);
    await prisma.user.update({ where: { id: userId }, data: { password: hashed } });

    res.json({ message: 'Contrasena actualizada exitosamente' });
  } catch (error) {
    res.status(500).json({ error: 'Error al cambiar contrasena' });
  }
}
