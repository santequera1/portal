/**
 * Importación de estudiantes y sus cuotas desde el Excel "formato plataforma".
 *
 *   npx ts-node scripts/import-excel.ts                 → SIMULACIÓN: valida y muestra el reporte, no escribe nada
 *   npx ts-node scripts/import-excel.ts --apply         → importa (todo o nada, en una sola transacción)
 *   npx ts-node scripts/import-excel.ts --file otro.xlsx --start 2026-02-01
 *
 * Reglas de seguridad:
 *  - NUNCA borra estudiantes, cuotas ni pagos existentes.
 *  - Si un estudiante ya existe (mismo nº de documento, o mismo nombre+apellido en la misma institución):
 *      · si NO tiene cuotas, se le crean las cuotas del Excel (no se modifican sus datos personales);
 *      · si ya tiene cuotas, se OMITE.
 *  - Si un grado/programa no se reconoce, la fila es un ERROR (antes se asignaba en silencio a la primera clase).
 *  - Con errores no se importa nada, salvo que se pase --skip-invalid (importa solo las filas válidas).
 *  - Queda registrado en la bitácora de auditoría con el hash SHA-256 del archivo.
 */
import crypto from 'crypto';
import fs from 'fs';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { PrismaClient, Prisma } from '@prisma/client';
import { audit } from '../src/services/audit.service';
import { nextSequence, orgPrefix } from '../src/services/sequence.service';

const prisma = new PrismaClient();

// ---------------------------------------------------------------------------
// Parámetros (ajustables por línea de comandos)
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const APPLY = args.includes('--apply');
const SKIP_INVALID = args.includes('--skip-invalid');
const FILE = path.resolve(arg('file') || path.join(__dirname, '..', 'formato plataforma cartagena  fundisalud 2026.xlsx'));
/** Inicio del año académico: primera cuota y primera matrícula */
const START = new Date(`${arg('start') || '2026-02-01'}T00:00:00`);
/** Día del mes en que vencen las cuotas */
const DUE_DAY = 1;

/**
 * Plan Fundisalud por semestre en que está el estudiante (decisión vigente desde el commit 8212fec):
 * el programa dura 3 semestres; cada semestre = 1 matrícula + 5 cuotas mensuales.
 */
const FUNDISALUD_PLAN: Record<number, { matriculas: number; cuotas: number }> = {
  1: { matriculas: 3, cuotas: 15 },
  2: { matriculas: 2, cuotas: 10 },
  3: { matriculas: 1, cuotas: 5 },
};
const MONTHS_PER_SEMESTER = 5;

// Grados de Minerva en el Excel → nombre de la clase en el sistema
const MINERVA_GRADE_ALIASES: Record<string, string> = {
  '6°': '6°',
  '7°': '7°',
  '8°': '8°',
  '9°': '9°',
  '8°y9°': '8°', // Ciclo IV agrupa 8° y 9° — se asigna a 8° (ver advertencias)
  '10°': '10°',
  '11°': '11°',
  '10°y11°': '10°',
};

// Programas de Fundisalud en el Excel (normalizados) → nombre de la clase en el sistema
const FUNDISALUD_PROGRAM_ALIASES: Record<string, string> = {
  'atencion integral a la primera infancia': 'Atencion a la Primera Infancia',
  'atencion a la primera infancia': 'Atencion a la Primera Infancia',
  'gestion administrativa': 'Gestion Administrativa',
  'administracion en salud': 'Administracion en Salud',
  'seguridad ocupacional': 'Seguridad Ocupacional',
  'tecnico en sistema': 'Tecnico en Sistemas',
  'tecnico en sistemas': 'Tecnico en Sistemas',
  'auxiliar de enfermeria': 'Auxiliar de Enfermeria',
  'auxiliar en enfermeria': 'Auxiliar de Enfermeria',
  'auxiliar de farmacia': 'Auxiliar en Farmacia',
  'auxiliar en farmacia': 'Auxiliar en Farmacia',
  'auxiliar contable': 'Auxiliar Contable',
};

// ---------------------------------------------------------------------------
// Utilidades de limpieza
// ---------------------------------------------------------------------------
const clean = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim().replace(/\s+/g, ' '));
const noAccents = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s: string) => noAccents(clean(s).toLowerCase());
const titleCase = (s: string) => clean(s).toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());

function excelDate(v: unknown): Date | null {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v);
    return d ? new Date(d.y, d.m - 1, d.d) : null;
  }
  const s = clean(v);
  // Formato del Excel: MM/DD/YYYY
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return new Date(+m[3], +m[1] - 1, +m[2]);
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function docType(v: string): string | null {
  const s = norm(v).replace(/[^a-z]/g, '');
  const map: Record<string, string> = { ti: 'TI', cc: 'CC', ce: 'CE', pa: 'PA', pp: 'PA', ppt: 'PPT', rc: 'RC', nuip: 'NUIP' };
  return map[s] || (s ? s.toUpperCase() : null);
}

function gender(v: string): string {
  const s = norm(v);
  return s.startsWith('f') ? 'Femenino' : 'Masculino';
}

function health(v: string): { tipoSalud: string | null; eps: string | null } {
  const s = clean(v);
  if (!s) return { tipoSalud: null, eps: null };
  if (norm(s).includes('sisben')) return { tipoSalud: 'SISBEN', eps: s };
  return { tipoSalud: 'EPS', eps: titleCase(s) };
}

function bloodGroup(v: string): string | null {
  const s = clean(v).toUpperCase().replace(/\s/g, '').replace(/^0/, 'O');
  return /^(A|B|AB|O)[+-]$/.test(s) ? s : null;
}

function phone(v: unknown): string | null {
  const s = clean(v).replace(/\D/g, '');
  return s || null;
}

function romanToInt(v: string): number | null {
  const s = clean(v).toUpperCase();
  const map: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };
  if (map[s]) return map[s];
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

function monthDate(base: Date, addMonths: number): Date {
  return new Date(base.getFullYear(), base.getMonth() + addMonths, DUE_DAY);
}

// ---------------------------------------------------------------------------
// Modelo de fila validada
// ---------------------------------------------------------------------------
interface PlannedFee { feeType: 'matricula' | 'mensualidad'; amount: number; dueDate: Date; description: string; installmentNumber?: number }
interface PlannedStudent {
  sheet: string;
  row: number; // número de fila en Excel (1 = encabezado)
  org: 'minerva' | 'fundisalud';
  data: Omit<Prisma.StudentUncheckedCreateInput, 'admissionNo' | 'classId' | 'sectionId' | 'organizationId'>;
  className: string;
  fees: PlannedFee[];
  errors: string[];
  warnings: string[];
}

function parseMinerva(rows: unknown[][]): PlannedStudent[] {
  const out: PlannedStudent[] = [];
  rows.slice(1).forEach((r, i) => {
    const nombre = clean(r[1]);
    if (!nombre) return;
    const errors: string[] = [];
    const warnings: string[] = [];
    const gradeRaw = clean(r[3]);
    const gradeKey = gradeRaw.replace(/\s+/g, '').replace(/\|/g, '').toLowerCase().replace(/y/g, 'y');
    const className = MINERVA_GRADE_ALIASES[gradeKey];
    if (!className) errors.push(`Grado "${gradeRaw}" no reconocido`);
    if (gradeRaw.includes('|')) warnings.push(`Grado "${gradeRaw}" corregido a "${className}"`);
    if (gradeKey === '8°y9°') warnings.push('Ciclo IV (8° y 9°) asignado a la clase 8°');
    const ciclo = clean(r[4]).toUpperCase();
    if (className === '6°' && ciclo === 'V') warnings.push('Grado 6° con ciclo V: revisar (el ciclo III corresponde a 6°-7°)');

    const matricula = Math.round(Number(r[24]) || 0);
    const pension = Math.round(Number(r[25]) || 0);
    const total = Math.round(Number(r[26]) || 0);
    let meses = 10;
    if (pension > 0 && total > 0) {
      const calc = (total - matricula) / pension;
      if (Number.isInteger(calc) && calc > 0 && calc <= 12) meses = calc;
      else errors.push(`Total anual ${total} no cuadra con matricula ${matricula} + pension ${pension} x N`);
    }
    if (!matricula && !pension) errors.push('Sin valores de matricula ni pension');

    const doc = clean(r[13]);
    if (!doc) warnings.push('Sin numero de documento');
    const fees: PlannedFee[] = [];
    if (matricula > 0) fees.push({ feeType: 'matricula', amount: matricula, dueDate: monthDate(START, 0), description: `Matricula ${START.getFullYear()}` });
    for (let m = 0; m < meses && pension > 0; m++) {
      fees.push({ feeType: 'mensualidad', amount: pension, dueDate: monthDate(START, m), description: `Pension ${m + 1}/${meses}`, installmentNumber: m + 1 });
    }

    const h = health(clean(r[16]));
    const responsable = titleCase(clean(r[21]));
    out.push({
      sheet: 'Minerva',
      row: i + 2,
      org: 'minerva',
      className: className || gradeRaw,
      errors,
      warnings,
      fees,
      data: {
        name: titleCase(nombre),
        lastName: titleCase(clean(r[2])) || null,
        gender: gender(clean(r[6])),
        dateOfBirth: excelDate(r[7]),
        nationality: titleCase(clean(r[8])) || 'Colombiana',
        email: clean(r[9]).toLowerCase() || null,
        phone: phone(r[10]),
        bloodGroup: bloodGroup(clean(r[11])),
        tipoIdentificacion: docType(clean(r[12])),
        numeroIdentificacion: doc ? doc.replace(/\D/g, '') : null,
        fechaExpedicion: excelDate(r[14]),
        ...h,
        numeroContrato: clean(r[17]) || null,
        numeroPoliza: clean(r[18]) || null,
        numeroCotizacion: clean(r[19]) || null,
        certificado: clean(r[20]) || null,
        responsableTipo: responsable ? 'Acudiente' : null,
        acudienteNombre: responsable || null,
        address: titleCase(clean(r[22])) || null,
        enrollmentDate: START,
        status: 'active',
      },
    });
  });
  return out;
}

function parseFundisalud(rows: unknown[][]): PlannedStudent[] {
  const out: PlannedStudent[] = [];
  rows.slice(1).forEach((r, i) => {
    const nombre = clean(r[0]);
    if (!nombre) return;
    const errors: string[] = [];
    const warnings: string[] = [];
    const programRaw = clean(r[12]);
    const className = FUNDISALUD_PROGRAM_ALIASES[norm(programRaw)];
    if (!className) errors.push(`Programa "${programRaw}" no reconocido (agregue un alias en FUNDISALUD_PROGRAM_ALIASES)`);

    let sem = romanToInt(clean(r[13]));
    if (!sem) {
      warnings.push('Semestre vacio: se asume semestre I');
      sem = 1;
    }
    const plan = FUNDISALUD_PLAN[sem];
    if (!plan) errors.push(`Semestre ${sem} fuera del plan (1-3)`);

    const matricula = Math.round(Number(r[18]) || 0);
    const pension = Math.round(Number(r[19]) || 0);
    if (!matricula && !pension) errors.push('Sin valores de matricula ni pension');

    const inicio = excelDate(r[17]);
    const doc = clean(r[10]);
    if (!doc) warnings.push('Sin numero de documento');

    const fees: PlannedFee[] = [];
    if (plan) {
      for (let k = 0; k < plan.matriculas && matricula > 0; k++) {
        fees.push({ feeType: 'matricula', amount: matricula, dueDate: monthDate(START, k * MONTHS_PER_SEMESTER), description: `Matricula semestre ${sem + k}` });
      }
      for (let m = 0; m < plan.cuotas && pension > 0; m++) {
        fees.push({ feeType: 'mensualidad', amount: pension, dueDate: monthDate(START, m), description: `Cuota ${m + 1}/${plan.cuotas}`, installmentNumber: m + 1 });
      }
    }

    const h = health(clean(r[15]));
    out.push({
      sheet: 'Fundisalud',
      row: i + 2,
      org: 'fundisalud',
      className: className || programRaw,
      errors,
      warnings,
      fees,
      data: {
        name: titleCase(nombre),
        lastName: titleCase(clean(r[1])) || null,
        gender: gender(clean(r[2])),
        dateOfBirth: excelDate(r[3]),
        nationality: titleCase(clean(r[4])) || 'Colombiana',
        email: clean(r[5]).toLowerCase() || null,
        phone: phone(r[6]),
        bloodGroup: bloodGroup(clean(r[7])),
        tipoIdentificacion: docType(clean(r[8])),
        numeroIdentificacion: doc ? doc.replace(/\D/g, '') : null,
        fechaExpedicion: excelDate(r[11]),
        ...h,
        address: titleCase(clean(r[16])) || null,
        semester: sem,
        enrollmentDate: inicio || START,
        status: 'active',
      },
    });
  });
  return out;
}

// ---------------------------------------------------------------------------
async function main() {
  if (!fs.existsSync(FILE)) throw new Error(`No existe el archivo ${FILE}`);
  const buffer = fs.readFileSync(FILE);
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const wb = XLSX.read(buffer);
  for (const s of ['Minerva', 'Fundisalud']) if (!wb.Sheets[s]) throw new Error(`Falta la hoja "${s}"`);

  console.log(`\nArchivo: ${FILE}\nSHA-256: ${fileHash}\nInicio año académico: ${START.toISOString().slice(0, 10)}\nModo: ${APPLY ? 'IMPORTAR' : 'SIMULACION (use --apply para importar)'}\n`);

  const sheetRows = (n: string) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' }) as unknown[][];
  const planned = [...parseMinerva(sheetRows('Minerva')), ...parseFundisalud(sheetRows('Fundisalud'))];

  // Referencias en BD
  const orgs = await prisma.organization.findMany({ include: { sedes: { orderBy: { id: 'asc' } } } });
  const orgOf = (key: 'minerva' | 'fundisalud') => orgs.find(o => o.code.toLowerCase().startsWith(key.slice(0, 3)));
  const classes = await prisma.class.findMany({ include: { sections: { orderBy: { name: 'asc' } } } });
  const feeTypes = await prisma.feeType.findMany();
  const ftMatricula = feeTypes.find(f => norm(f.name).startsWith('matricul'));
  const ftMensualidad = feeTypes.find(f => norm(f.name) === 'mensualidad');
  if (!ftMatricula || !ftMensualidad) throw new Error('Faltan los tipos de cuota "Matricula" y "Mensualidad"');

  // Validaciones contra la BD y duplicados dentro del archivo
  const seenDocs = new Map<string, string>();
  for (const p of planned) {
    const org = orgOf(p.org);
    if (!org) { p.errors.push(`No existe la institucion ${p.org}`); continue; }
    const cls = classes.find(c => c.organizationId === org.id && norm(c.name) === norm(p.className));
    if (!cls && p.errors.length === 0) p.errors.push(`La clase "${p.className}" no existe en ${org.name}`);
    if (cls && cls.sections.length === 0) p.errors.push(`La clase "${cls.name}" no tiene secciones`);
    const doc = p.data.numeroIdentificacion as string | null;
    if (doc) {
      const prev = seenDocs.get(doc);
      if (prev) p.errors.push(`Documento ${doc} repetido en el archivo (tambien en ${prev})`);
      seenDocs.set(doc, `${p.sheet} fila ${p.row}`);
    }
  }

  const existing = await prisma.student.findMany({
    select: { id: true, name: true, lastName: true, numeroIdentificacion: true, organizationId: true, admissionNo: true, _count: { select: { fees: true } } },
  });
  const isExisting = (p: PlannedStudent) => {
    const org = orgOf(p.org);
    return existing.find(e =>
      (p.data.numeroIdentificacion && e.numeroIdentificacion === p.data.numeroIdentificacion) ||
      (e.organizationId === org?.id && norm(e.name) === norm(String(p.data.name)) && norm(e.lastName || '') === norm(String(p.data.lastName || ''))),
    );
  };

  // Reporte
  let errCount = 0;
  let skipCount = 0;
  const toImport: Array<PlannedStudent & { existingId?: number }> = [];
  for (const p of planned) {
    const ex = isExisting(p);
    const label = `${p.sheet} fila ${String(p.row).padStart(3)}  ${p.data.name} ${p.data.lastName || ''}`.padEnd(60);
    if (ex && ex._count.fees > 0) {
      skipCount++;
      console.log(`  OMITIDO   ${label} ya existe con ${ex._count.fees} cuotas (${ex.admissionNo})`);
      continue;
    }
    if (p.errors.length) {
      errCount++;
      console.log(`  ERROR     ${label} ${p.errors.join('; ')}`);
      continue;
    }
    toImport.push({ ...p, existingId: ex?.id });
    const total = p.fees.reduce((s, f) => s + f.amount, 0);
    const tag = ex ? 'CUOTAS  ' : 'OK      ';
    const note = ex ? ` (estudiante existente ${ex.admissionNo}: solo se agregan cuotas)` : '';
    console.log(`  ${tag}  ${label} → ${p.className.padEnd(32)} ${p.fees.length} cuotas, $${total.toLocaleString('es-CO')}${note}`);
    for (const w of p.warnings) console.log(`              ⚠ ${w}`);
  }

  const totalFees = toImport.reduce((s, p) => s + p.fees.length, 0);
  const totalAmount = toImport.reduce((s, p) => s + p.fees.reduce((a, f) => a + f.amount, 0), 0);
  const withFeesOnly = toImport.filter(p => p.existingId).length;
  console.log(`\nResumen: ${planned.length} filas | ${toImport.length - withFeesOnly} estudiantes nuevos | ${withFeesOnly} existentes sin cuotas (se les agregan) | ${skipCount} omitidos | ${errCount} con error`);
  console.log(`Cuotas a crear: ${totalFees} por $${totalAmount.toLocaleString('es-CO')}`);
  const warnings = toImport.reduce((s, p) => s + p.warnings.length, 0);
  if (warnings) console.log(`Advertencias: ${warnings} (revise las lineas ⚠)`);

  if (!APPLY) {
    console.log('\nSimulacion terminada. No se escribio nada en la base de datos.');
    return;
  }
  if (errCount && !SKIP_INVALID) {
    console.log('\nHay filas con error. Corrija el Excel o use --skip-invalid para importar solo las validas. No se importo nada.');
    process.exitCode = 1;
    return;
  }
  if (!toImport.length) {
    console.log('\nNada que importar.');
    return;
  }

  const year = START.getFullYear();
  const result = await prisma.$transaction(async tx => {
    let students = 0;
    let fees = 0;
    for (const p of toImport) {
      const org = orgOf(p.org)!;
      let st: { id: number };
      if (p.existingId) {
        // Re-verificar dentro de la transacción que siga sin cuotas
        const count = await tx.fee.count({ where: { studentId: p.existingId } });
        if (count > 0) continue;
        st = { id: p.existingId };
      } else {
        const cls = classes.find(c => c.organizationId === org.id && norm(c.name) === norm(p.className))!;
        const section = cls.sections.find(s => s.name === 'A') || cls.sections[0];
        const prefix = orgPrefix(org.code);
        const n = await nextSequence(tx, `ADM:${prefix}:${year}`);
        st = await tx.student.create({
          data: {
            ...p.data,
            admissionNo: `${prefix}-${year}-${String(n).padStart(4, '0')}`,
            classId: cls.id,
            sectionId: section.id,
            organizationId: org.id,
            sedeId: org.sedes[0]?.id ?? null,
          },
        });
        students++;
      }
      for (const f of p.fees) {
        await tx.fee.create({
          data: {
            studentId: st.id,
            feeTypeId: f.feeType === 'matricula' ? ftMatricula.id : ftMensualidad.id,
            amount: f.amount,
            dueDate: f.dueDate,
            description: f.description,
            installmentNumber: f.installmentNumber ?? null,
            source: 'IMPORT',
          },
        });
        fees++;
      }
    }
    await audit(tx, { id: 0, name: 'Script import-excel', role: 'SYSTEM' }, {
      action: 'IMPORT',
      entityType: 'STUDENT',
      summary: `Importacion desde "${path.basename(FILE)}": ${students} estudiantes y ${fees} cuotas por $${totalAmount.toLocaleString('es-CO')} (SHA-256 ${fileHash.slice(0, 16)}…)`,
      after: { file: path.basename(FILE), sha256: fileHash, students, fees, totalAmount, start: START, skipped: skipCount, errors: errCount },
    });
    return { students, fees };
  }, { timeout: 120000 });

  console.log(`\nIMPORTADO: ${result.students} estudiantes y ${result.fees} cuotas.`);
}

main()
  .catch(err => {
    console.error('\nLa importacion fallo, no se guardo nada:', err.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
