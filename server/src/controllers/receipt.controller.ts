import { Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { HttpError, sendError, toInt } from '../utils/httpError';

const receiptInclude = {
  payment: {
    include: {
      allocations: { include: { fee: { include: { feeType: true } } } },
      receivedBy: { select: { id: true, name: true } },
    },
  },
  student: {
    select: {
      id: true, name: true, lastName: true, admissionNo: true, numeroIdentificacion: true, tipoIdentificacion: true,
      phone: true, email: true, address: true, acudienteNombre: true, class: true, section: true, organization: true, sede: true,
    },
  },
} as const;

export async function getReceipts(req: AuthRequest, res: Response) {
  try {
    const { studentId, status, search, organizationId, page = '1', limit = '20' } = req.query;
    const pageNum = toInt(page, 'page');
    const limitNum = Math.min(200, toInt(limit, 'limit'));
    const where: any = {};
    if (studentId) where.studentId = toInt(studentId, 'studentId');
    if (organizationId) where.organizationId = toInt(organizationId, 'organizationId');
    if (status) where.status = String(status);
    if (search) where.receiptNumber = { contains: String(search) };

    const [receipts, total] = await Promise.all([
      prisma.receipt.findMany({ where, include: receiptInclude, skip: (pageNum - 1) * limitNum, take: limitNum, orderBy: { id: 'desc' } }),
      prisma.receipt.count({ where }),
    ]);
    res.json({ receipts, total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) });
  } catch (error) {
    sendError(res, error, 'Error al obtener recibos');
  }
}

export async function getReceipt(req: AuthRequest, res: Response) {
  try {
    const receipt = await prisma.receipt.findUnique({ where: { id: toInt(req.params.id) }, include: receiptInclude });
    if (!receipt) throw new HttpError(404, 'Recibo no encontrado');
    res.json(receipt);
  } catch (error) {
    sendError(res, error, 'Error al obtener recibo');
  }
}

export async function getReceiptByPayment(req: AuthRequest, res: Response) {
  try {
    const receipt = await prisma.receipt.findUnique({ where: { paymentId: toInt(req.params.paymentId) }, include: receiptInclude });
    if (!receipt) throw new HttpError(404, 'Recibo no encontrado para este pago');
    res.json(receipt);
  } catch (error) {
    sendError(res, error, 'Error al obtener recibo');
  }
}
