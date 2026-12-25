import { Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { generateAdmissionNo } from '../utils/generateAdmissionNo';
import { decorateFee, studentCredit, withTx, registerPayment } from '../services/finance.service';
import { actorOf } from '../middleware/auth';
import { sendError, toInt, toPesos, HttpError } from '../utils/httpError';
import { audit } from '../services/audit.service';
import { studentScopeOf, studentWhere, studentInScope } from '../services/scope.service';
import { can } from '../config/permissions';

export async function getStudents(req: AuthRequest, res: Response) {
  try {
    const { page = '1', limit = '20', classId, sectionId, search, status, organizationId, sedeId } = req.query;
    const pageNum = parseInt(page as string);
    const limitNum = parseInt(limit as string);
    const skip = (pageNum - 1) * limitNum;

    const where: any = {};
    if (organizationId) where.organizationId = parseInt(organizationId as string);
    if (sedeId) where.sedeId = parseInt(sedeId as string);
    if (classId) where.classId = parseInt(classId as string);
    if (sectionId) where.sectionId = parseInt(sectionId as string);
    if (status) where.status = status;
    if (search) {
      where.OR = [
        { name: { contains: search as string } },
        { lastName: { contains: search as string } },
        { admissionNo: { contains: search as string } },
        { numeroIdentificacion: { contains: search as string } },
        { fatherName: { contains: search as string } },
        { acudienteNombre: { contains: search as string } },
        { phone: { contains: search as string } },
        { email: { contains: search as string } },
        { acudienteTelefono: { contains: search as string } },
      ];
    }

    // Alcance: el docente solo ve los estudiantes de sus grupos
    Object.assign(where, { AND: [studentWhere(await studentScopeOf(req.user))] });

    const [students, total] = await Promise.all([
      prisma.student.findMany({
        where,
        include: { class: true, section: true, sede: true },
        skip,
        take: limitNum,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.student.count({ where }),
    ]);

    res.json({ students, total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener estudiantes' });
  }
}

export async function getStudent(req: AuthRequest, res: Response) {
  try {
    const id = toInt(req.params.id);
    // Fuera de su alcance responde 404, igual que si no existiera (no revela quién está inscrito)
    if (!(await studentInScope(await studentScopeOf(req.user), id))) {
      return res.status(404).json({ error: 'Estudiante no encontrado' });
    }
    const student = await prisma.student.findUnique({
      where: { id },
      include: {
        class: true,
        section: true,
        sede: true,
        organization: true,
        fees: {
          include: {
            feeType: true,
            allocations: {
              include: {
                payment: {
                  select: {
                    id: true, status: true, method: true, paidAt: true, reference: true, amount: true,
                    receivedBy: { select: { id: true, name: true } },
                    receipt: { select: { id: true, receiptNumber: true, status: true, verificationCode: true } },
                  },
                },
              },
            },
          },
          orderBy: { dueDate: 'asc' },
        },
        receipts: {
          include: {
            payment: { include: { allocations: { include: { fee: { include: { feeType: true } } } }, receivedBy: { select: { id: true, name: true } } } },
          },
          orderBy: { id: 'desc' },
        },
        attendances: { orderBy: { date: 'desc' }, take: 30 },
      },
    });

    if (!student) {
      return res.status(404).json({ error: 'Estudiante no encontrado' });
    }

    // Compute financial summary
    let totalFees = 0;
    let totalPaid = 0;
    let nextPaymentDue: Date | null = null;
    let nextPaymentAmount = 0;
    const conceptSummary: Record<string, { total: number; paid: number; pending: number; count: number }> = {};

    const fees = student.fees.map(f => {
      const d = decorateFee(f);
      return {
        ...d,
        // Compatibilidad: pagos activos aplicados a la cuota
        payments: f.allocations
          .filter(a => a.payment.status === 'ACTIVE')
          .map(a => ({ ...a.payment, amount: a.amount, totalPaymentAmount: a.payment.amount, date: a.payment.paidAt, receipt: a.payment.receipt })),
      };
    });

    for (const fee of fees) {
      if (fee.storedStatus === 'VOIDED') continue;
      const paid = fee.totalPaid;
      const pending = fee.balance;
      totalFees += fee.netAmount;
      totalPaid += paid;

      const conceptName = fee.feeType?.name || 'Otro';
      if (!conceptSummary[conceptName]) {
        conceptSummary[conceptName] = { total: 0, paid: 0, pending: 0, count: 0 };
      }
      conceptSummary[conceptName].total += fee.netAmount;
      conceptSummary[conceptName].paid += paid;
      conceptSummary[conceptName].pending += pending;
      conceptSummary[conceptName].count += 1;

      // Find next pending fee
      if (pending > 0) {
        const dueDate = new Date(fee.dueDate);
        if (!nextPaymentDue || dueDate < nextPaymentDue) {
          nextPaymentDue = dueDate;
          nextPaymentAmount = pending;
        }
      }
    }

    const financialSummary = {
      totalFees,
      totalPaid,
      totalPending: totalFees - totalPaid,
      nextPaymentDue: nextPaymentDue?.toISOString() || null,
      nextPaymentAmount,
      conceptBreakdown: Object.entries(conceptSummary).map(([name, data]) => ({
        name,
        ...data,
      })),
    };

    const role = req.user?.role;
    const attendances = can(role, 'ACADEMIC_VIEW') ? student.attendances : [];
    // Quien no maneja dinero (p. ej. docentes) recibe la ficha sin cuotas, pagos ni recibos
    if (!can(role, 'FIN_COLLECT')) {
      return res.json({ ...student, attendances, fees: [], receipts: [], balance: 0, financialSummary: null, financeHidden: true });
    }

    const credit = await studentCredit(prisma as any, student.id);
    res.json({ ...student, attendances, fees, balance: credit, financialSummary: { ...financialSummary, credit } });
  } catch (error) {
    sendError(res, error, 'Error al obtener estudiante');
  }
}

/** Campos que el cliente nunca puede fijar: los calcula el servidor. */
const SERVER_FIELDS = ['id', 'admissionNo', 'organizationId', 'balance', 'userId', 'createdAt', 'updatedAt'];

function withoutServerFields(body: Record<string, any>) {
  const data = { ...body };
  for (const key of SERVER_FIELDS) delete data[key];
  return data;
}

/**
 * Ubicación del estudiante: la institución SIEMPRE sale del curso (no del selector del
 * encabezado ni del cliente). Valida que la sección sea de ese curso y la sede de esa institución.
 */
async function resolvePlacement(classIdRaw: unknown, sectionIdRaw: unknown, sedeIdRaw: unknown) {
  const classId = toInt(classIdRaw, 'curso');
  const sectionId = toInt(sectionIdRaw, 'seccion');
  const cls = await prisma.class.findUnique({ where: { id: classId }, include: { sections: { select: { id: true } } } });
  if (!cls) throw new HttpError(400, 'El curso seleccionado no existe');
  if (!cls.sections.some(s => s.id === sectionId)) throw new HttpError(400, 'La seccion seleccionada no pertenece a ese curso');

  const sedeNum = sedeIdRaw === undefined || sedeIdRaw === null || sedeIdRaw === '' ? 0 : toInt(sedeIdRaw, 'sede');
  let sedeId: number | null = null;
  if (sedeNum > 0) {
    const sede = await prisma.sede.findUnique({ where: { id: sedeNum } });
    if (!sede) throw new HttpError(400, 'La sede seleccionada no existe');
    if (sede.organizationId !== cls.organizationId) throw new HttpError(400, 'La sede seleccionada no pertenece a la institucion del curso. Elija una sede de esa institucion.');
    sedeId = sedeNum;
  }
  return { classId, sectionId, sedeId, organizationId: cls.organizationId };
}

export async function createStudent(req: AuthRequest, res: Response) {
  try {
    // Validate required fields
    if (!req.body.classId || !req.body.sectionId) {
      return res.status(400).json({ error: 'Clase y sección son campos requeridos' });
    }
    const placement = await resolvePlacement(req.body.classId, req.body.sectionId, req.body.sedeId);

    const admissionNo = await generateAdmissionNo();
    const data: Record<string, any> = { ...withoutServerFields(req.body), admissionNo };

    // Convert date strings to Date objects, remove empty strings
    data.dateOfBirth = data.dateOfBirth ? new Date(data.dateOfBirth) : null;
    data.fechaExpedicion = data.fechaExpedicion ? new Date(data.fechaExpedicion) : null;
    data.fechaSalida = data.fechaSalida ? new Date(data.fechaSalida) : null;

    // Strip empty strings for optional fields (Prisma expects null, not "")
    // IMPORTANT: Don't convert classId and sectionId to null - they are required
    for (const key of Object.keys(data)) {
      if (data[key] === '' && key !== 'classId' && key !== 'sectionId') {
        data[key] = null;
      }
    }

    Object.assign(data, placement);

    const actor = actorOf(req);
    const student = await withTx(async tx => {
      const st = await tx.student.create({ data: data as any, include: { class: true, section: true } });
      await audit(tx, actor, {
        action: 'CREATE', entityType: 'STUDENT', entityId: st.id,
        summary: `Registrado estudiante ${st.name} ${st.lastName || ''} (${st.admissionNo}) en ${st.class.name}`,
        after: data,
      });
      return st;
    });

    res.status(201).json(student);
  } catch (error: any) {
    if (error instanceof HttpError) return sendError(res, error, 'Error al crear estudiante');
    console.error('Error al crear estudiante:', error);

    // Handle Prisma foreign key constraint errors
    if (error.code === 'P2003') {
      const field = error.meta?.field_name;
      let message = 'Error: Referencia inválida';

      if (field?.includes('class')) {
        message = 'La clase seleccionada no existe';
      } else if (field?.includes('section')) {
        message = 'La sección seleccionada no existe';
      } else if (field?.includes('organization')) {
        message = 'La organización seleccionada no existe';
      } else if (field?.includes('sede')) {
        message = 'La sede seleccionada no existe';
      }

      return res.status(400).json({
        error: message,
        detail: `Verifica que classId=${req.body.classId}, sectionId=${req.body.sectionId}${req.body.organizationId ? `, organizationId=${req.body.organizationId}` : ''}${req.body.sedeId ? `, sedeId=${req.body.sedeId}` : ''} existan en la base de datos`
      });
    }

    res.status(500).json({ error: 'Error al crear estudiante' });
  }
}

export async function updateStudent(req: AuthRequest, res: Response) {
  try {
    const id = toInt(req.params.id);
    const data = withoutServerFields(req.body);

    // Fechas: solo se tocan las que vienen (antes, una edición parcial borraba las demás)
    for (const k of ['dateOfBirth', 'fechaExpedicion', 'fechaSalida']) {
      if (k in data) data[k] = data[k] ? new Date(data[k]) : null;
    }

    // Strip empty strings for optional fields
    for (const key of Object.keys(data)) {
      if (data[key] === '') data[key] = null;
    }

    // Si cambia curso, seccion o sede, se recalcula la ubicacion (institucion incluida)
    if ('classId' in data || 'sectionId' in data || 'sedeId' in data) {
      const current = await prisma.student.findUnique({ where: { id }, select: { classId: true, sectionId: true, sedeId: true } });
      if (!current) throw new HttpError(404, 'Estudiante no encontrado');
      const placement = await resolvePlacement(
        'classId' in data ? data.classId : current.classId,
        'sectionId' in data ? data.sectionId : current.sectionId,
        'sedeId' in data ? data.sedeId : current.sedeId,
      );
      Object.assign(data, placement);
    }

    const actor = actorOf(req);
    const student = await withTx(async tx => {
      const before = await tx.student.findUnique({ where: { id } });
      if (!before) throw new HttpError(404, 'Estudiante no encontrado');
      const st = await tx.student.update({ where: { id }, data, include: { class: true, section: true } });
      // Bitácora: solo los campos que cambiaron, con su valor anterior y el nuevo
      const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : v ?? null);
      const changed = Object.keys(data).filter(k => k in before && norm((before as any)[k]) !== norm((st as any)[k]));
      if (changed.length) {
        await audit(tx, actor, {
          action: 'UPDATE', entityType: 'STUDENT', entityId: id,
          summary: `Editado estudiante ${st.name} ${st.lastName || ''} (${st.admissionNo}): ${changed.join(', ')}`,
          before: Object.fromEntries(changed.map(k => [k, norm((before as any)[k])])),
          after: Object.fromEntries(changed.map(k => [k, norm((st as any)[k])])),
        });
      }
      return st;
    });

    res.json(student);
  } catch (error) {
    sendError(res, error, 'Error al actualizar estudiante');
  }
}

export async function deleteStudent(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const id = toInt(req.params.id);
    await withTx(async tx => {
      // Notas y asistencia se borran en cascada con el estudiante: con cualquier historial, no se borra
      const where = { studentId: id };
      const [fees, payments, attendances, marks, plans, claims, certificates] = await Promise.all([
        tx.fee.count({ where }), tx.payment.count({ where }), tx.attendance.count({ where }), tx.mark.count({ where }),
        tx.studentPaymentPlan.count({ where }), tx.paymentClaim.count({ where }), tx.certificate.count({ where }),
      ]);
      if (fees + payments + plans + claims + certificates > 0) {
        throw new HttpError(409, 'El estudiante tiene historial financiero y no puede eliminarse. Cambie su estado a inactivo o retirado.');
      }
      if (attendances + marks > 0) {
        throw new HttpError(409, 'El estudiante tiene notas o asistencia registradas y no puede eliminarse. Cambie su estado a inactivo o retirado.');
      }
      const st = await tx.student.delete({ where: { id } });
      await audit(tx, actor, { action: 'DELETE', entityType: 'STUDENT', entityId: id, summary: `Eliminado estudiante ${st.name} ${st.lastName || ''} (${st.admissionNo})`, before: st });
    });
    res.json({ message: 'Estudiante eliminado' });
  } catch (error) {
    sendError(res, error, 'Error al eliminar estudiante');
  }
}

/**
 * POST /students/:id/balance — abono a saldo a favor.
 * Ahora es un pago real en caja (con recibo) aplicado a "saldo a favor".
 */
export async function addStudentBalance(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const amount = toPesos(req.body.amount);
    if (amount <= 0) return res.status(400).json({ error: 'El monto debe ser mayor a 0' });
    const studentId = toInt(req.params.id);
    const result = await withTx(tx => registerPayment(tx, actor, {
      studentId,
      allocations: [],
      creditAmount: amount,
      method: req.body.method || 'CASH',
      bank: req.body.bank,
      reference: req.body.reference,
      payerName: req.body.payerName,
      notes: req.body.description,
      source: 'CASHIER',
      receivedById: actor.id,
    }));
    const newBalance = await studentCredit(prisma as any, studentId);
    res.json({ message: 'Abono registrado exitosamente', ...result, newBalance });
  } catch (error) {
    sendError(res, error, 'Error al registrar abono');
  }
}

/** POST /students/pay-with-balance — aplica saldo a favor a una cuota (genera recibo de aplicación) */
export async function payFeeWithBalance(req: AuthRequest, res: Response) {
  try {
    const actor = actorOf(req);
    const { feeId, studentId, useBalance } = req.body;
    const amount = toPesos(useBalance);
    if (amount <= 0) return res.status(400).json({ error: 'El monto debe ser mayor a 0' });
    const result = await withTx(tx => registerPayment(tx, actor, {
      studentId: toInt(studentId, 'studentId'),
      allocations: [{ feeId: toInt(feeId, 'feeId'), amount }],
      method: 'BALANCE',
      source: 'CASHIER',
      receivedById: actor.id,
    }));
    const remainingBalance = await studentCredit(prisma as any, toInt(studentId, 'studentId'));
    res.status(201).json({ message: 'Pago realizado con saldo', ...result, remainingBalance });
  } catch (error) {
    sendError(res, error, 'Error al pagar con saldo');
  }
}
