// Matriz de permisos financieros. Un solo lugar para decidir quién puede qué.
//
// CASHIER (cajero): solo cobra, abre/cierra SU caja y radica reclamos o solicitudes.
// ACCOUNTANT (contador): lo del cajero + crear cuotas, egresos, ver reportes, revisar cierres.
// ADMIN / SUPER_ADMIN: además aprueban solicitudes (anulaciones, descuentos, ediciones).
// ASSISTANT (asistente administrativo): revisa inscripciones, matricula y edita estudiantes. Nada de dinero.

export const ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  ACCOUNTANT: 'ACCOUNTANT',
  CASHIER: 'CASHIER',
  ASSISTANT: 'ASSISTANT',
} as const;

export const PERM = {
  /** Registrar pagos, abrir/cerrar su propia caja, consultar estado de cuenta */
  FIN_COLLECT: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'CASHIER'],
  /** Ver cartera, reportes financieros, transacciones */
  FIN_VIEW: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'],
  /** Crear cuotas, egresos, gestionar reclamos, solicitar descuentos */
  FIN_MANAGE: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'],
  /** Aprobar o rechazar solicitudes */
  FIN_APPROVE: ['SUPER_ADMIN', 'ADMIN'],
  /** Revisar cierres de caja de otros usuarios */
  CASH_REVIEW: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'],
  /** Ver bitácora de auditoría */
  AUDIT_VIEW: ['SUPER_ADMIN', 'ADMIN'],
  /** Configurar recargos por mora y parámetros financieros */
  FIN_CONFIG: ['SUPER_ADMIN', 'ADMIN'],

  // ---- Académico y estudiantes (antes, cualquier usuario con sesión veía todo) ----
  // STUDENT y PARENT no están en ninguno: su portal tendrá rutas propias (/api/portal/*)
  // que toman al estudiante de la sesión, nunca de la dirección.
  /** Datos de referencia del personal: cursos, sedes, materias, horarios, eventos, exámenes, tablero */
  STAFF_AREA: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'CASHIER', 'TEACHER', 'ASSISTANT'],
  /** Ver estudiantes. TEACHER solo los de sus grupos (lo filtra scope.service) */
  STUDENTS_VIEW: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'CASHIER', 'TEACHER', 'ASSISTANT'],
  /** Crear y editar datos de estudiantes */
  STUDENTS_EDIT: ['SUPER_ADMIN', 'ADMIN', 'ASSISTANT'],
  /** Ver asistencia y notas. TEACHER solo las de sus grupos */
  ACADEMIC_VIEW: ['SUPER_ADMIN', 'ADMIN', 'TEACHER'],
  /** Ficha completa del personal (teléfono, correo, cuenta). Los demás ven nombre y cargo */
  STAFF_DIRECTORY: ['SUPER_ADMIN', 'ADMIN'],

  // ---- Matrícula e inscripción en línea ----
  /** Matricular (crear la matrícula del periodo y sus cobros según el plan) */
  ENROLL: ['SUPER_ADMIN', 'ADMIN', 'ASSISTANT'],
  /** Cambiar el estado de una matrícula (retiro, graduación) y crear periodos */
  ENROLL_MANAGE: ['SUPER_ADMIN', 'ADMIN'],
  /** Revisar solicitudes de inscripción y sus documentos */
  APPLICATIONS_REVIEW: ['SUPER_ADMIN', 'ADMIN', 'ASSISTANT'],
  /** Configurar documentos exigidos, texto de autorización y abrir/cerrar la inscripción */
  APPLICATIONS_CONFIG: ['SUPER_ADMIN', 'ADMIN'],
} as const satisfies Record<string, readonly string[]>;

export function can(role: string | undefined, perm: keyof typeof PERM): boolean {
  return !!role && (PERM[perm] as readonly string[]).includes(role);
}
