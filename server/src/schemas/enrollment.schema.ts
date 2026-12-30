import { z } from 'zod';

// Debe coincidir con src/lib/enrollment.ts (pantalla)

const paymentSchema = z.object({
  paymentPlanId: z.number().int().positive().nullable().optional(),
  enrollmentFee: z.number().min(0),
  tuitionAmount: z.number().min(0),
  installments: z.number().int().min(0).max(24),
  firstDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Fecha invalida'),
  tuitionStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Fecha invalida').nullable().optional(),
});

export const createEnrollmentSchema = z
  .object({
    studentId: z.number().int().positive().nullable().optional(),
    applicationId: z.number().int().positive().nullable().optional(),
    newStudent: z.record(z.any()).nullable().optional(),
    academicSessionId: z.number().int().positive(),
    classId: z.number().int().positive(),
    sectionId: z.number().int().positive(),
    sedeId: z.number().int().positive().nullable().optional(),
    semester: z.number().int().min(1).max(12).nullable().optional(),
    previousOutcome: z.enum(['APROBADA', 'REPROBADA', 'RETIRADA', 'GRADUADA']).optional(),
    payment: paymentSchema.nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
  })
  .refine(d => !!d.studentId || !!d.newStudent || !!d.applicationId, { message: 'Indique el estudiante', path: ['studentId'] });

export const enrollmentStatusSchema = z.object({
  status: z.enum(['ACTIVA', 'APROBADA', 'REPROBADA', 'RETIRADA', 'GRADUADA']),
  reason: z.string().trim().min(5, 'Explique el motivo').max(500),
});

export const createPeriodSchema = z.object({
  organizationId: z.number().int().positive(),
  name: z.string().trim().min(4).max(20),
  type: z.enum(['ANUAL', 'SEMESTRAL']),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
});

export const classPeriodSchema = z.object({
  periodType: z.enum(['ANUAL', 'SEMESTRAL']),
  totalSemesters: z.number().int().min(1).max(12).nullable(),
  enrollmentFee: z.number().int().min(0).max(100_000_000).nullable().optional(),
  tuitionAmount: z.number().int().min(0).max(100_000_000).nullable().optional(),
  installments: z.number().int().min(1).max(24).nullable().optional(),
});

// ---------------------------------------------------------------- Inscripción

const docTypes = ['RC', 'TI', 'CC', 'CE', 'PPT', 'PAS'] as const;
const docNumber = z.string().trim().regex(/^[A-Za-z0-9-]{4,20}$/, 'Número de documento inválido (solo números y letras, sin puntos)');
const phone = z.string().trim().regex(/^[0-9 +()-]{7,20}$/, 'Teléfono inválido');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const optionalEmail = z.string().trim().email('Correo inválido').max(120).nullable().optional().or(z.literal(''));

export const createApplicationSchema = z.object({
  organizationId: z.number().int().positive(),
  sedeId: z.number().int().positive().nullable().optional(),
  classId: z.number().int().positive(),
  academicSessionId: z.number().int().positive().nullable().optional(),
  semester: z.number().int().min(1).max(12).nullable().optional(),
  firstName: z.string().trim().min(2, 'Escriba los nombres').max(60),
  lastName: z.string().trim().min(2, 'Escriba los apellidos').max(60),
  docType: z.enum(docTypes),
  docNumber,
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de nacimiento inválida'),
  gender: z.enum(['Masculino', 'Femenino'], { errorMap: () => ({ message: 'Elija el sexo' }) }),
  phone,
  email: optionalEmail,
  address: optionalText(150),
  birthPlace: optionalText(80),
  eps: optionalText(80),
  guardian: z
    .object({
      name: z.string().trim().min(5, 'Escriba el nombre completo del acudiente').max(120),
      docType: z.enum(docTypes),
      docNumber,
      phone,
      email: optionalEmail,
      relationship: z.enum(['MADRE', 'PADRE', 'ACUDIENTE', 'OTRO']),
    })
    .nullable()
    .optional(),
  acceptance: z.object({
    accepted: z.literal(true, { errorMap: () => ({ message: 'Debe aceptar la autorización de datos' }) }),
    legalVersionId: z.number().int().positive(),
    name: z.string().trim().min(5, 'Escriba el nombre de quien autoriza').max(150),
    docNumber,
  }),
  // Casilla trampa: las personas no la ven; los robots la llenan
  website: z.string().max(300).optional(),
});

export const accessSchema = z.object({
  number: z.string().trim().min(10).max(30),
  code: z.string().trim().min(6).max(20),
});
