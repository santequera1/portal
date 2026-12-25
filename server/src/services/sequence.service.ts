import crypto from 'crypto';
import { Prisma } from '@prisma/client';

/**
 * Consecutivo atómico. Se incrementa dentro de la transacción del llamador,
 * así que si la transacción falla el número no se consume, y una vez confirmado
 * nunca se reutiliza (los recibos no se borran, se anulan).
 */
export async function nextSequence(tx: Prisma.TransactionClient, key: string): Promise<number> {
  const row = await tx.sequence.upsert({
    where: { key },
    create: { key, value: 1 },
    update: { value: { increment: 1 } },
  });
  return row.value;
}

/** Prefijo corto por institución: MINERVA -> MIN, FUNDISALUD -> FDS */
export function orgPrefix(code: string | null | undefined): string {
  const c = (code || '').toUpperCase();
  if (c.startsWith('MIN')) return 'MIN';
  if (c.startsWith('FUN')) return 'FDS';
  return (c.slice(0, 3) || 'GEN').padEnd(3, 'X');
}

export async function nextNumber(
  tx: Prisma.TransactionClient,
  kind: 'REC' | 'PYS' | 'ECT' | 'RCL',
  orgCode: string | null | undefined,
  year = new Date().getFullYear(),
): Promise<string> {
  const prefix = orgPrefix(orgCode);
  const n = await nextSequence(tx, `${kind}:${prefix}:${year}`);
  return `${kind}-${prefix}-${year}-${String(n).padStart(5, '0')}`;
}

// Sin caracteres ambiguos (0/O, 1/I/L)
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Código de verificación pública (va en el QR). 12 caracteres ≈ 59 bits. */
export function verificationCode(length = 12): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}
