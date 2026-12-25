/**
 * Cierre del año 2026 (decisión de rectoría, 25/12/2026). Operación única, repetible sin efectos dobles.
 *
 *   npx ts-node scripts/cierre-2026.ts            → SIMULACIÓN: muestra lo que haría, no escribe nada
 *   npx ts-node scripts/cierre-2026.ts --apply    → aplica
 *
 *  1. Anula TODAS las cuotas que no estén anuladas: 2026 no tiene control de pagos en el sistema.
 *     No se borra nada: cada cuota queda VOIDED con motivo y su entrada en la bitácora.
 *  2. Desactiva las cuentas de ejemplo que no usa ninguna persona real (se pueden reactivar).
 *  3. Renombra 10° y 11° de Minerva como Ciclo V (10°) y Ciclo VI (11°).
 *
 * Antes de --apply en producción: respaldo con  sqlite3 <db> ".backup <copia>"
 */
import prisma from '../src/config/database';
import { withTx, voidFee } from '../src/services/finance.service';
import { audit, Actor } from '../src/services/audit.service';

const APPLY = process.argv.includes('--apply');
const REASON = 'Año 2026 sin control de pagos en el sistema (decisión de rectoría, 25/12/2026). El control inicia con las matrículas de febrero de 2027.';
const DEMO_USERS = ['rodriguez@minerva.edu.co', 'gomez@minerva.edu.co', 'padre@minerva.edu.co'];
const RENAMES = [
  { order: 10, startsWith: '10', to: 'Ciclo V (10°)' },
  { order: 11, startsWith: '11', to: 'Ciclo VI (11°)' },
];
const BATCH = 200;

const cop = (n: number) => '$' + Math.round(n).toLocaleString('es-CO');

async function main() {
  const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', active: true }, orderBy: { id: 'asc' } });
  if (!admin) throw new Error('No hay un SUPER_ADMIN activo para firmar la operación');
  const actor: Actor = { id: admin.id, name: admin.name, role: admin.role, ip: 'script cierre-2026' };

  // ---- 1. Cuotas
  const fees = await prisma.fee.findMany({ where: { status: { not: 'VOIDED' } }, select: { id: true, amount: true, dueDate: true }, orderBy: { id: 'asc' } });
  const total = fees.reduce((s, f) => s + f.amount, 0);
  const from2027 = fees.filter(f => f.dueDate >= new Date('2027-02-01'));
  console.log(`Cuotas por anular: ${fees.length} (${cop(total)}); de ellas vencen desde feb-2027: ${from2027.length}`);

  // ---- 2. Cuentas de ejemplo
  const demo = await prisma.user.findMany({ where: { email: { in: DEMO_USERS }, active: true }, select: { id: true, email: true, role: true } });
  console.log(`Cuentas por desactivar: ${demo.map(u => `${u.email} (${u.role})`).join(', ') || 'ninguna'}`);

  // ---- 3. Nombres de ciclos
  const minerva = await prisma.organization.findUnique({ where: { code: 'MINERVA' } });
  const renames: Array<{ id: number; from: string; to: string }> = [];
  for (const r of RENAMES) {
    const cls = minerva && await prisma.class.findFirst({ where: { organizationId: minerva.id, order: r.order } });
    if (cls && cls.name !== r.to && cls.name.startsWith(r.startsWith)) renames.push({ id: cls.id, from: cls.name, to: r.to });
  }
  console.log(`Cursos por renombrar: ${renames.map(r => `${r.from} → ${r.to}`).join(', ') || 'ninguno'}`);

  if (!APPLY) {
    console.log('\nSIMULACIÓN: no se escribió nada. Repita con --apply para aplicar.');
    return;
  }

  if (fees.length) {
    await withTx(tx => audit(tx, actor, {
      action: 'BULK_VOID', entityType: 'FEE', entityId: null,
      summary: `Cierre 2026: anulación de ${fees.length} cuotas por ${cop(total)}. Motivo: ${REASON}`,
      after: { count: fees.length, total, feeIds: fees.map(f => f.id) },
    }));
    for (let i = 0; i < fees.length; i += BATCH) {
      const chunk = fees.slice(i, i + BATCH);
      await withTx(async tx => { for (const f of chunk) await voidFee(tx, actor, f.id, REASON); });
      console.log(`  anuladas ${Math.min(i + BATCH, fees.length)}/${fees.length}`);
    }
  }

  for (const u of demo) {
    await withTx(async tx => {
      await tx.user.update({ where: { id: u.id }, data: { active: false } });
      await audit(tx, actor, { action: 'UPDATE', entityType: 'USER', entityId: u.id, summary: `Cuenta de ejemplo desactivada: ${u.email} (${u.role}). Sus contraseñas de fábrica son públicas.`, before: { active: true }, after: { active: false } });
    });
    console.log(`  desactivada ${u.email}`);
  }

  for (const r of renames) {
    await withTx(async tx => {
      await tx.class.update({ where: { id: r.id }, data: { name: r.to } });
      await audit(tx, actor, { action: 'UPDATE', entityType: 'CLASS', entityId: r.id, summary: `Curso renombrado: ${r.from} → ${r.to}`, before: { name: r.from }, after: { name: r.to } });
    });
    console.log(`  renombrado ${r.from} → ${r.to}`);
  }

  const left = await prisma.fee.count({ where: { status: { not: 'VOIDED' } } });
  console.log(`\nListo. Cuotas sin anular que quedan: ${left}`);
}

main()
  .catch(e => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
