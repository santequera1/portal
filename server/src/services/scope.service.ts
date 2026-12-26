import prisma from '../config/database';

/**
 * Alcance: a qué estudiantes llega quien hace la petición. Se decide SIEMPRE en el servidor.
 *  - Administración, contabilidad, caja y asistente administrativo: todos.
 *  - Docente: solo los estudiantes de los grupos (secciones) que tiene asignados.
 *  - Cualquier otro rol: ninguno (estudiantes y acudientes tendrán su propio portal).
 */
export type StudentScope = { all: true } | { all: false; sectionIds: number[] };

const FULL_ACCESS = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'CASHIER', 'ASSISTANT'];

export async function studentScopeOf(user: { id: number; role: string } | undefined): Promise<StudentScope> {
  if (!user) return { all: false, sectionIds: [] };
  if (FULL_ACCESS.includes(user.role)) return { all: true };
  if (user.role === 'TEACHER') {
    const staff = await prisma.staffMember.findUnique({
      where: { userId: user.id },
      select: { teacherAssignments: { select: { sectionId: true } } },
    });
    return { all: false, sectionIds: [...new Set((staff?.teacherAssignments ?? []).map(a => a.sectionId))] };
  }
  return { all: false, sectionIds: [] };
}

/** Condición de Prisma para filtrar estudiantes por alcance */
export function studentWhere(scope: StudentScope) {
  return scope.all ? {} : { sectionId: { in: scope.sectionIds } };
}

export function sectionInScope(scope: StudentScope, sectionId: number | null | undefined) {
  return scope.all || (sectionId != null && scope.sectionIds.includes(sectionId));
}

export async function studentInScope(scope: StudentScope, studentId: number) {
  if (scope.all) return true;
  const st = await prisma.student.findUnique({ where: { id: studentId }, select: { sectionId: true } });
  return !!st && scope.sectionIds.includes(st.sectionId);
}
