import { Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { HttpError, sendError, toInt, toPesos, formatCOP } from '../utils/httpError';
import { actorOf } from '../middleware/auth';
import { audit } from '../services/audit.service';
import { withTx } from '../services/finance.service';
import { nextNumber } from '../services/sequence.service';
import { createApprovalRequest, HistoricalPaymentPayload } from '../services/approval.service';

const claimInclude = {
  student: { select: { id: true, name: true, lastName: true, admissionNo: true, numeroIdentificacion: true, class: true, organization: true } },
  notes: { orderBy: { createdAt: 'asc' as const } },
};

export async function listClaims(req: AuthRequest, res: Response) {
  try {
    const { status, studentId, receivedByName, search, page = '1', limit = '50' } = req.query;
    const where: any = {};
    if (status) where.status = String(status);
    if (studentId) where.studentId = toInt(studentId, 'studentId');
    if (receivedByName) where.receivedByName = { contains: String(receivedByName) };
    if (search) {
      const q = String(search);
      where.OR = [
        { claimNumber: { contains: q } },
        { claimantName: { contains: q } },
        { receivedByName: { contains: q } },
        { student: { OR: [{ name: { contains: q } }, { lastName: { contains: q } }, { numeroIdentificacion: { contains: q } }] } },
      ];
    }
    const pageNum = toInt(page, 'page');
    const limitNum = Math.min(200, toInt(limit, 'limit'));
    const [claims, total] = await Promise.all([
      prisma.paymentClaim.findMany({ where, include: claimInclude, orderBy: { createdAt: 'desc' }, skip: (pageNum - 1) * limitNum, take: limitNum }),
      prisma.paymentClaim.count({ where }),
    ]);

    // Resumen antifraude: a quién dicen los reclamantes que le entregaron el dinero
    const all = await prisma.paymentClaim.findMany({
      where: { receivedByName: { not: null } },
      select: { receivedByName: true, claimedAmount: true, status: true },
    });
    const byReceiver: Record<string, { name: string; count: number; amount: number; validated: number }> = {};
    for (const c of all) {
      const key = (c.receivedByName || '').trim().toUpperCase();
      if (!key) continue;
      byReceiver[key] ??= { name: c.receivedByName!.trim(), count: 0, amount: 0, validated: 0 };
      byReceiver[key].count++;
      byReceiver[key].amount += c.claimedAmount;
      if (c.status === 'VALIDATED') byReceiver[key].validated++;
    }

    res.json({
      claims,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      byReceiver: Object.values(byReceiver).sort((a, b) => b.amount - a.amount),
    });
  } catch (error) {
    sendError(res, error, 'Error al listar reclamos');
  }
}

export async function getClaim(req: AuthRequest, res: Response) {
  try {
    const id = toInt(req.params.id);
    const claim = await prisma.paymentClaim.findUnique({ where: { id }, include: claimInclude });
    if (!claim) throw new HttpError(404, 'Reclamo no encontrado');
    const attachments = await prisma.attachment.findMany({ where: { entityType: 'CLAIM', entityId: id } });
    const request = claim.resultingRequestId
      ? await prisma.approvalRequest.findUnique({ where: { id: claim.resultingRequestId } })
      : null;
    res.json({ ...claim, attachments, request });
  } catch (error) {
    sendError(res, error, 'Error al obtener reclamo');
  }
}

export async function createClaim(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const b = req.body;
    if (!b.claimantName?.trim()) throw new HttpError(400, 'Nombre de quien reclama requerido');
    if (!b.description?.trim()) throw new HttpError(400, 'Describa el reclamo');
    const amount = toPesos(b.claimedAmount, 'monto reclamado');
    if (amount <= 0) throw new HttpError(400, 'El monto reclamado debe ser mayor a cero');
    const studentId = toInt(b.studentId, 'studentId');

    const claim = await withTx(async tx => {
      const student = await tx.student.findUnique({ where: { id: studentId }, include: { organization: true } });
      if (!student) throw new HttpError(404, 'Estudiante no encontrado');
      const c = await tx.paymentClaim.create({
        data: {
          claimNumber: await nextNumber(tx, 'RCL', student.organization?.code),
          studentId,
          claimantName: b.claimantName.trim(),
          claimantPhone: b.claimantPhone || null,
          claimantDocument: b.claimantDocument || null,
          claimedAmount: amount,
          claimedDate: b.claimedDate ? new Date(b.claimedDate) : null,
          claimedMethod: b.claimedMethod || null,
          claimedReference: b.claimedReference || null,
          claimedReceiptInfo: b.claimedReceiptInfo || null,
          receivedByName: b.receivedByName?.trim() || null,
          description: b.description.trim(),
          createdById: actor.id,
        },
      });
      if (Array.isArray(b.attachmentIds) && b.attachmentIds.length) {
        await tx.attachment.updateMany({
          where: { id: { in: b.attachmentIds.map(Number) }, entityType: 'CLAIM', entityId: 0, uploadedById: actor.id },
          data: { entityId: c.id },
        });
      }
      await audit(tx, actor, {
        action: 'CREATE', entityType: 'CLAIM', entityId: c.id,
        summary: `Reclamo ${c.claimNumber}: ${c.claimantName} dice haber pagado ${formatCOP(amount)} por ${student.name} ${student.lastName || ''}${c.receivedByName ? ` (entregado a ${c.receivedByName})` : ''}`,
        after: c,
      });
      return c;
    });
    res.status(201).json(claim);
  } catch (error) {
    sendError(res, error, 'Error al crear reclamo');
  }
}

export async function addClaimNote(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const id = toInt(req.params.id);
    const text: string = (req.body.text || '').trim();
    if (text.length < 3) throw new HttpError(400, 'Escriba la nota');
    const note = await withTx(async tx => {
      const claim = await tx.paymentClaim.findUnique({ where: { id } });
      if (!claim) throw new HttpError(404, 'Reclamo no encontrado');
      if (claim.status === 'OPEN' && req.body.startInvestigation) {
        await tx.paymentClaim.update({ where: { id }, data: { status: 'INVESTIGATING', assignedToId: actor.id } });
      }
      const n = await tx.claimNote.create({ data: { claimId: id, text, createdById: actor.id, createdBy: actor.name || '' } });
      await audit(tx, actor, { action: 'NOTE', entityType: 'CLAIM', entityId: id, summary: `Nota en reclamo ${claim.claimNumber}: ${text.slice(0, 200)}` });
      return n;
    });
    res.status(201).json(note);
  } catch (error) {
    sendError(res, error, 'Error al agregar nota');
  }
}

/**
 * POST /claims/:id/validate — el reclamo es válido: se genera una solicitud
 * HISTORICAL_PAYMENT que un administrador debe aprobar para que el pago exista.
 */
export async function validateClaim(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const id = toInt(req.params.id);
    const claim = await prisma.paymentClaim.findUnique({ where: { id } });
    if (!claim) throw new HttpError(404, 'Reclamo no encontrado');
    if (claim.status === 'VALIDATED' || claim.status === 'REJECTED') throw new HttpError(409, 'El reclamo ya fue resuelto');
    if (claim.resultingRequestId) {
      const r = await prisma.approvalRequest.findUnique({ where: { id: claim.resultingRequestId } });
      if (r?.status === 'PENDING') throw new HttpError(409, `Ya hay una solicitud pendiente (#${r.id}) para este reclamo`);
    }

    const b = req.body;
    const payload: HistoricalPaymentPayload = {
      studentId: claim.studentId,
      allocations: (b.allocations || []).map((a: any) => ({ feeId: toInt(a.feeId, 'feeId'), amount: toPesos(a.amount) })),
      creditAmount: toPesos(b.creditAmount || 0),
      method: b.method || claim.claimedMethod || 'CASH',
      bank: b.bank || null,
      reference: b.reference ?? claim.claimedReference,
      payerName: claim.claimantName,
      payerDocument: claim.claimantDocument,
      paidAt: b.paidAt || claim.claimedDate?.toISOString() || new Date().toISOString(),
      receivedByName: claim.receivedByName,
      notes: `Reclamo ${claim.claimNumber}${claim.claimedReceiptInfo ? ` | Recibo fisico: ${claim.claimedReceiptInfo}` : ''}`,
      claimId: claim.id,
    };
    const reason = (b.reason || '').trim() || `Reclamo ${claim.claimNumber} validado: ${claim.description}`;
    const request = await createApprovalRequest(actor, 'HISTORICAL_PAYMENT', payload, reason);

    await withTx(async tx => {
      await tx.paymentClaim.update({ where: { id }, data: { status: 'INVESTIGATING', resultingRequestId: request.id } });
      // Los soportes del reclamo acompañan la solicitud
      const atts = await tx.attachment.findMany({ where: { entityType: 'CLAIM', entityId: id } });
      for (const a of atts) {
        const { id: _i, createdAt: _c, ...rest } = a;
        await tx.attachment.create({ data: { ...rest, entityType: 'APPROVAL', entityId: request.id } });
      }
      await audit(tx, actor, {
        action: 'VALIDATE', entityType: 'CLAIM', entityId: id,
        summary: `Reclamo ${claim.claimNumber} enviado a aprobacion como pago historico (solicitud #${request.id})`,
      });
    });
    res.status(202).json({ message: 'Reclamo validado. El pago se registrara cuando un administrador apruebe la solicitud.', request });
  } catch (error) {
    sendError(res, error, 'Error al validar reclamo');
  }
}

export async function rejectClaim(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const id = toInt(req.params.id);
    const resolution: string = (req.body.resolution || '').trim();
    if (resolution.length < 10) throw new HttpError(400, 'Explique por que se rechaza (minimo 10 caracteres)');
    const updated = await withTx(async tx => {
      const claim = await tx.paymentClaim.findUnique({ where: { id } });
      if (!claim) throw new HttpError(404, 'Reclamo no encontrado');
      if (claim.status === 'VALIDATED' || claim.status === 'REJECTED') throw new HttpError(409, 'El reclamo ya fue resuelto');
      const u = await tx.paymentClaim.update({
        where: { id },
        data: { status: 'REJECTED', resolution, resolvedById: actor.id, resolvedAt: new Date() },
      });
      await audit(tx, actor, { action: 'REJECT', entityType: 'CLAIM', entityId: id, summary: `Reclamo ${claim.claimNumber} rechazado: ${resolution}` });
      return u;
    });
    res.json(updated);
  } catch (error) {
    sendError(res, error, 'Error al rechazar reclamo');
  }
}
