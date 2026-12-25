import { Response } from 'express';
import prisma from '../config/database';
import { can } from '../config/permissions';
import { AuthRequest } from '../types';
import { sendError, toInt } from '../utils/httpError';
import { actorOf } from '../middleware/auth';
import {
  createApprovalRequest, reviewApprovalRequest, cancelApprovalRequest, ApprovalType, APPROVAL_LABEL,
} from '../services/approval.service';

export async function listApprovals(req: AuthRequest, res: Response) {
  try {
    const { status, type, mine, page = '1', limit = '50' } = req.query;
    const where: any = {};
    if (status) where.status = String(status);
    if (type) where.type = String(type);
    // Quien no aprueba solo ve sus propias solicitudes
    if (mine === 'true' || !can(req.user!.role, 'FIN_APPROVE')) where.requestedById = req.user!.id;
    const pageNum = toInt(page, 'page');
    const limitNum = Math.min(200, toInt(limit, 'limit'));
    const [requests, total, pendingCount] = await Promise.all([
      prisma.approvalRequest.findMany({
        where,
        include: {
          requestedBy: { select: { id: true, name: true, role: true } },
          reviewedBy: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.approvalRequest.count({ where }),
      prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
    ]);
    const attachments = await prisma.attachment.findMany({
      where: { entityType: 'APPROVAL', entityId: { in: requests.map(r => r.id) } },
      select: { id: true, entityId: true, fileName: true, mimeType: true, size: true },
    });
    res.json({
      requests: requests.map(r => ({
        ...r,
        payload: JSON.parse(r.payload),
        typeLabel: APPROVAL_LABEL[r.type as ApprovalType] || r.type,
        attachments: attachments.filter(a => a.entityId === r.id),
      })),
      total,
      pendingCount,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
    });
  } catch (error) {
    sendError(res, error, 'Error al listar solicitudes');
  }
}

export async function createApproval(req: AuthRequest, res: Response) {
  try {
    const { type, payload, reason, attachmentIds } = req.body;
    const ids = Array.isArray(attachmentIds) ? attachmentIds.map((x: unknown) => toInt(x)) : [];
    const request = await createApprovalRequest(actorOf(req), type, payload || {}, reason, ids);
    res.status(201).json(request);
  } catch (error) {
    sendError(res, error, 'Error al crear solicitud');
  }
}

export async function approve(req: AuthRequest, res: Response) {
  try {
    const out = await reviewApprovalRequest(actorOf(req), toInt(req.params.id), 'APPROVE', req.body.notes);
    res.json(out);
  } catch (error) {
    sendError(res, error, 'Error al aprobar solicitud');
  }
}

export async function reject(req: AuthRequest, res: Response) {
  try {
    const out = await reviewApprovalRequest(actorOf(req), toInt(req.params.id), 'REJECT', req.body.notes);
    res.json(out);
  } catch (error) {
    sendError(res, error, 'Error al rechazar solicitud');
  }
}

export async function cancel(req: AuthRequest, res: Response) {
  try {
    res.json(await cancelApprovalRequest(actorOf(req), toInt(req.params.id)));
  } catch (error) {
    sendError(res, error, 'Error al cancelar solicitud');
  }
}
