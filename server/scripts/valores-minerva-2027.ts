/**
 * Valores máximos de matrícula de Minerva (indicación de rectoría, 29/12/2026). Repetible sin efectos dobles.
 *
 *   npx ts-node scripts/valores-minerva-2027.ts            → SIMULACIÓN: muestra lo que haría
 *   npx ts-node scripts/valores-minerva-2027.ts --apply    → aplica
 *
 *  1. Crea Prejardín y Jardín antes de Transición (grupos A y B, como Transición), si no existen.
 *  2. Pone la matrícula máxima de cada grado:
 *       Prejardín 255.534 · Jardín 257.479 · Transición a 9° 247.948 · Ciclo V y VI 136.371 por semestre
 *
 * Antes de --apply en producción: respaldo con  sqlite3 <db> ".backup <copia>"
 */
import prisma from '../src/config/database';
import { auditNow, Actor } from '../src/services/audit.service';

const APPLY = process.argv.includes('--apply');
const NEW_GRADES = [
  { name: 'Prejardín', order: -2 },
  { name: 'Jardín', order: -1 },
];
const feeFor = (name: string): number | null => {
  const n = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (n.startsWith('prejardin')) return 255_534;
  if (n.startsWith('jardin')) return 257_479;
  if (n.startsWith('ciclo v') || /^1[01]°/.test(n)) return 136_371; // Ciclo V (10°) y Ciclo VI (11°), por semestre
  if (n.startsWith('transicion') || /^[1-9]°/.test(n)) return 247_948;
  return null;
};
const cop = (n: number) => '$' + Math.round(n).toLocaleString('es-CO');

async function main() {
  const org = await prisma.organization.findFirst({ where: { code: 'MINERVA' } });
  if (!org) throw new Error('No existe la institución MINERVA');
  const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', active: true }, orderBy: { id: 'asc' } });
  if (!admin) throw new Error('No hay un SUPER_ADMIN activo para firmar la operación');
  const actor: Actor = { id: admin.id, name: admin.name, role: admin.role, ip: 'script valores-minerva-2027' };

  const transicion = await prisma.class.findFirst({ where: { organizationId: org.id, order: 0 }, include: { sections: { orderBy: { name: 'asc' } } } });
  if (!transicion) throw new Error('No se encontró Transición (orden 0) en Minerva');

  // ---- 1. Grados nuevos
  for (const g of NEW_GRADES) {
    const exists = await prisma.class.findFirst({ where: { organizationId: org.id, order: g.order } });
    if (exists) { console.log(`Ya existe ${exists.name}`); continue; }
    const groups = transicion.sections.map(s => s.name);
    console.log(`Crear ${g.name} (grupos ${groups.join(', ')})`);
    if (!APPLY) continue;
    const c = await prisma.class.create({
      data: {
        name: g.name, order: g.order, sessionId: transicion.sessionId, category: transicion.category,
        organizationId: org.id, periodType: 'ANUAL', sections: { create: groups.map(name => ({ name })) },
      },
    });
    await auditNow(actor, { action: 'CREATE', entityType: 'CLASS', entityId: c.id, summary: `Grado ${c.name} creado en ${org.name} (grupos ${groups.join(', ')})`, after: { name: c.name, order: c.order } });
  }

  // ---- 2. Valores
  const classes = await prisma.class.findMany({ where: { organizationId: org.id }, orderBy: { order: 'asc' } });
  for (const c of classes) {
    const fee = feeFor(c.name);
    if (fee === null) { console.log(`  ${c.name}: sin valor en la lista, no se toca`); continue; }
    if (c.enrollmentFee === fee) { console.log(`  ${c.name}: ya tiene ${cop(fee)}`); continue; }
    console.log(`  ${c.name}: ${c.enrollmentFee ? cop(c.enrollmentFee) : 'sin valor'} → ${cop(fee)}`);
    if (!APPLY) continue;
    await prisma.class.update({ where: { id: c.id }, data: { enrollmentFee: fee } });
    await auditNow(actor, { action: 'UPDATE', entityType: 'CLASS', entityId: c.id, summary: `${c.name}: matrícula máxima ${cop(fee)} (indicación de rectoría)`, before: { enrollmentFee: c.enrollmentFee }, after: { enrollmentFee: fee } });
  }
  console.log(APPLY ? 'Aplicado.' : 'SIMULACIÓN: no se escribió nada. Use --apply para aplicar.');
}

main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
