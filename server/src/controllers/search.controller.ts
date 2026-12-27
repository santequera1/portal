import { Response } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../types';
import { studentScopeOf, studentWhere } from '../services/scope.service';
import { can } from '../config/permissions';

export async function search(req: AuthRequest, res: Response) {
  try {
    const { q, type } = req.query;
    const query = (q as string || '').trim();

    if (!query || query.length < 2) {
      return res.json([]);
    }

    const results: Array<{ id: number; name: string; type: string; detail: string }> = [];

    if (!type || type === 'STUDENT') {
      // Cada palabra debe aparecer en el nombre, el apellido, el documento, el código o un teléfono:
      // así "maria lopez" encuentra a María (nombre) López (apellido)
      const words = query.split(/\s+/).filter(Boolean).slice(0, 4);
      const students = await prisma.student.findMany({
        where: {
          AND: [
            studentWhere(await studentScopeOf(req.user)),
            ...words.map(w => ({
              OR: [
                { name: { contains: w } },
                { lastName: { contains: w } },
                { numeroIdentificacion: { contains: w } },
                { admissionNo: { contains: w } },
                { fatherPhone: { contains: w } },
                { motherPhone: { contains: w } },
              ],
            })),
          ],
        },
        select: { id: true, name: true, lastName: true, admissionNo: true, numeroIdentificacion: true, class: { select: { name: true } } },
        orderBy: { name: 'asc' },
        take: 10,
      });
      students.forEach(s => results.push({
        id: s.id,
        name: `${s.name} ${s.lastName || ''}`.trim(),
        type: 'STUDENT',
        detail: [s.class?.name, s.numeroIdentificacion ? `Doc. ${s.numeroIdentificacion}` : s.admissionNo].filter(Boolean).join(' · '),
      }));
    }

    if (!type || type === 'TEACHER') {
      // Buscar personal por teléfono o correo solo lo puede quien ve la ficha completa del personal
      const full = can(req.user?.role, 'STAFF_DIRECTORY');
      const staff = await prisma.staffMember.findMany({
        where: {
          OR: [
            { name: { contains: query } },
            ...(full ? [{ phone: { contains: query } }, { email: { contains: query } }] : []),
          ],
        },
        select: { id: true, name: true, designation: true },
        take: 10,
      });
      staff.forEach(s => results.push({
        id: s.id,
        name: s.name,
        type: 'TEACHER',
        detail: s.designation || 'Personal',
      }));
    }

    res.json(results.slice(0, 10));
  } catch (error) {
    res.status(500).json({ error: 'Error en la busqueda' });
  }
}
