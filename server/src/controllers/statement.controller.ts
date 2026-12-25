import { Request, Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { HttpError, sendError, toInt, formatCOP } from '../utils/httpError';
import { actorOf } from '../middleware/auth';
import { audit } from '../services/audit.service';
import { withTx, studentStatement } from '../services/finance.service';
import { nextNumber, verificationCode } from '../services/sequence.service';

/** GET /students/:id/statement */
export async function getStatement(req: AuthRequest, res: Response) {
  try {
    res.json(await studentStatement(toInt(req.params.id)));
  } catch (error) {
    sendError(res, error, 'Error al generar estado de cuenta');
  }
}

/**
 * POST /students/:id/certificates  body: { type: 'PAZ_Y_SALVO' | 'ESTADO_CUENTA', scope?: 'TOTAL' | 'A_LA_FECHA' }
 * El paz y salvo solo se emite si de verdad no hay deuda (total o vencida a la fecha).
 */
export async function issueCertificate(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const studentId = toInt(req.params.id);
    const type = req.body.type === 'ESTADO_CUENTA' ? 'ESTADO_CUENTA' : 'PAZ_Y_SALVO';
    const scope = req.body.scope === 'TOTAL' ? 'TOTAL' : 'A_LA_FECHA';

    const st = await studentStatement(studentId);
    if (!st.student.organizationId) throw new HttpError(400, 'El estudiante no tiene institucion');

    if (type === 'PAZ_Y_SALVO') {
      const owed = scope === 'TOTAL' ? st.totals.balance : st.totals.dueToDate;
      if (owed > 0) {
        throw new HttpError(409, `No se puede emitir paz y salvo: el estudiante debe ${formatCOP(owed)}${scope === 'A_LA_FECHA' ? ' vencidos a la fecha' : ''}.`);
      }
    }

    const snapshot = {
      student: {
        id: st.student.id,
        name: `${st.student.name} ${st.student.lastName || ''}`.trim(),
        document: `${st.student.tipoIdentificacion || ''} ${st.student.numeroIdentificacion || ''}`.trim(),
        admissionNo: st.student.admissionNo,
        class: st.student.class?.name,
        section: st.student.section?.name,
        organization: st.student.organization?.name,
      },
      totals: st.totals,
      fees: st.fees
        .filter(f => f.storedStatus !== 'VOIDED')
        .map(f => ({ id: f.id, concept: f.description || f.feeType.name, installment: f.installmentNumber, dueDate: f.dueDate, amount: f.netAmount, paid: f.totalPaid, balance: f.balance, status: f.status })),
      asOf: st.asOf,
    };

    const cert = await withTx(async tx => {
      const c = await tx.certificate.create({
        data: {
          number: await nextNumber(tx, type === 'PAZ_Y_SALVO' ? 'PYS' : 'ECT', st.student.organization?.code),
          verificationCode: verificationCode(),
          type,
          studentId,
          organizationId: st.student.organizationId!,
          scope: type === 'PAZ_Y_SALVO' ? scope : null,
          snapshot: JSON.stringify(snapshot),
          issuedById: actor.id,
        },
      });
      await audit(tx, actor, {
        action: 'ISSUE', entityType: 'CERTIFICATE', entityId: c.id,
        summary: `${type === 'PAZ_Y_SALVO' ? `Paz y salvo (${scope === 'TOTAL' ? 'total' : 'a la fecha'})` : 'Estado de cuenta'} ${c.number} para ${snapshot.student.name}`,
      });
      return c;
    });
    res.status(201).json({ ...cert, snapshot });
  } catch (error) {
    sendError(res, error, 'Error al emitir certificado');
  }
}

export async function listCertificates(req: AuthRequest, res: Response) {
  try {
    const list = await prisma.certificate.findMany({ where: { studentId: toInt(req.params.id) }, orderBy: { createdAt: 'desc' } });
    res.json(list.map(c => ({ ...c, snapshot: JSON.parse(c.snapshot) })));
  } catch (error) {
    sendError(res, error, 'Error al listar certificados');
  }
}

function maskDocument(doc?: string | null) {
  if (!doc) return null;
  const d = doc.replace(/\s/g, '');
  return d.length <= 4 ? '****' : '*'.repeat(d.length - 4) + d.slice(-4);
}

/**
 * GET /public/verify/:code — SIN autenticación. Lo abre el QR impreso.
 * Devuelve solo lo necesario para confirmar autenticidad.
 */
export async function publicVerify(req: Request, res: Response) {
  try {
    const code = String(req.params.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 8) return res.status(400).json({ error: 'Codigo invalido' });

    const receipt = await prisma.receipt.findUnique({
      where: { verificationCode: code },
      include: {
        student: { select: { name: true, lastName: true, numeroIdentificacion: true, organization: { select: { name: true } } } },
        payment: { select: { method: true, paidAt: true } },
      },
    });
    if (receipt) {
      return res.json({
        type: 'RECIBO',
        number: receipt.receiptNumber,
        status: receipt.status,
        valid: receipt.status === 'VALID',
        date: receipt.payment.paidAt,
        amount: receipt.amount,
        concept: receipt.concept,
        method: receipt.payment.method,
        student: `${receipt.student.name} ${receipt.student.lastName || ''}`.trim(),
        document: maskDocument(receipt.student.numeroIdentificacion),
        organization: receipt.student.organization?.name,
        voidedAt: receipt.voidedAt,
      });
    }
    const cert = await prisma.certificate.findUnique({ where: { verificationCode: code } });
    if (cert) {
      const snap = JSON.parse(cert.snapshot);
      return res.json({
        type: cert.type === 'PAZ_Y_SALVO' ? 'PAZ Y SALVO' : 'ESTADO DE CUENTA',
        number: cert.number,
        status: cert.status,
        valid: cert.status === 'VALID',
        date: cert.createdAt,
        scope: cert.scope,
        student: snap.student?.name,
        document: maskDocument(snap.student?.document),
        organization: snap.student?.organization,
        balance: snap.totals?.balance,
      });
    }
    res.status(404).json({ error: 'No existe ningun documento con ese codigo. Podria ser falso.' });
  } catch (error) {
    sendError(res, error, 'Error al verificar');
  }
}
