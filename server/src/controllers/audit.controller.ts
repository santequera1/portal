import { Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { sendError, toInt } from '../utils/httpError';
import { verifyAuditChain } from '../services/audit.service';

export async function listAudit(req: AuthRequest, res: Response) {
  try {
    const { entityType, entityId, userId, action, from, to, search, page = '1', limit = '50' } = req.query;
    const where: any = {};
    if (entityType) where.entityType = String(entityType);
    if (entityId) where.entityId = toInt(entityId, 'entityId');
    if (userId) where.userId = toInt(userId, 'userId');
    if (action) where.action = String(action);
    if (search) where.summary = { contains: String(search) };
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(`${from}T00:00:00`);
      if (to) where.createdAt.lte = new Date(`${to}T23:59:59.999`);
    }
    const pageNum = toInt(page, 'page');
    const limitNum = Math.min(200, toInt(limit, 'limit'));
    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { id: 'desc' }, skip: (pageNum - 1) * limitNum, take: limitNum }),
      prisma.auditLog.count({ where }),
    ]);
    res.json({
      logs: logs.map(l => ({ ...l, before: l.before ? JSON.parse(l.before) : null, after: l.after ? JSON.parse(l.after) : null })),
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
    });
  } catch (error) {
    sendError(res, error, 'Error al obtener bitacora');
  }
}

export async function verifyAudit(_req: AuthRequest, res: Response) {
  try {
    res.json(await verifyAuditChain());
  } catch (error) {
    sendError(res, error, 'Error al verificar bitacora');
  }
}
