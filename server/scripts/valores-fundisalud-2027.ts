/**
 * Valores de Fundisalud por semestre (indicación de rectoría, 29/12/2026). Repetible sin efectos dobles.
 *
 *   npx ts-node scripts/valores-fundisalud-2027.ts            → SIMULACIÓN
 *   npx ts-node scripts/valores-fundisalud-2027.ts --apply    → aplica
 *
 * Todas las carreras: matrícula 210.000 y pensión 210.000 × 5 meses (1.050.000 el semestre).
 * Maquinaria Pesada: matrícula 210.000 y pensión 320.000 × 5 meses.
 * Los descuentos (10 a 50 %) los aplica administración o contabilidad al matricular.
 */
import prisma from '../src/config/database';
import { auditNow, Actor } from '../src/services/audit.service';

const APPLY = process.argv.includes('--apply');
const MONTHS = 5;
const valuesFor = (name: string) => {
  const n = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return { enrollmentFee: 210_000, tuitionAmount: n.includes('maquinaria') ? 320_000 : 210_000, installments: MONTHS };
};
const cop = (n: number | null) => (n ? '$' + Math.round(n).toLocaleString('es-CO') : 'sin valor');

async function main() {
  const org = await prisma.organization.findFirst({ where: { code: 'FUNDISALUD' } });
  if (!org) throw new Error('No existe la institución FUNDISALUD');
  const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', active: true }, orderBy: { id: 'asc' } });
  if (!admin) throw new Error('No hay un SUPER_ADMIN activo para firmar la operación');
  const actor: Actor = { id: admin.id, name: admin.name, role: admin.role, ip: 'script valores-fundisalud-2027' };

  const classes = await prisma.class.findMany({ where: { organizationId: org.id }, orderBy: { order: 'asc' } });
  for (const c of classes) {
    const v = valuesFor(c.name);
    if (c.enrollmentFee === v.enrollmentFee && c.tuitionAmount === v.tuitionAmount && c.installments === v.installments) { console.log(`  ${c.name}: ya está`); continue; }
    console.log(`  ${c.name}: matrícula ${cop(c.enrollmentFee)} → ${cop(v.enrollmentFee)}; pensión ${cop(c.tuitionAmount)} × ${c.installments ?? '-'} → ${cop(v.tuitionAmount)} × ${v.installments}`);
    if (!APPLY) continue;
    await prisma.class.update({ where: { id: c.id }, data: v });
    await auditNow(actor, { action: 'UPDATE', entityType: 'CLASS', entityId: c.id, summary: `${c.name}: matrícula ${cop(v.enrollmentFee)}, pensión ${cop(v.tuitionAmount)} × ${v.installments} meses (indicación de rectoría)`, before: { enrollmentFee: c.enrollmentFee, tuitionAmount: c.tuitionAmount, installments: c.installments }, after: v });
  }
  console.log(APPLY ? 'Aplicado.' : 'SIMULACIÓN: no se escribió nada. Use --apply para aplicar.');
}

main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
