import crypto from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../config/database';

type Tx = Prisma.TransactionClient | PrismaClient;

export interface Actor {
  id: number;
  name?: string;
  role?: string;
  ip?: string;
}

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: number | null;
  summary: string;
  before?: unknown;
  after?: unknown;
}

const GENESIS = '0'.repeat(64);

function canonical(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value);
}

function computeHash(prevHash: string, e: {
  createdAt: Date; userId: number | null; action: string; entityType: string;
  entityId: number | null; summary: string; before: string | null; after: string | null;
}): string {
  const payload = [
    prevHash,
    e.createdAt.toISOString(),
    e.userId ?? '',
    e.action,
    e.entityType,
    e.entityId ?? '',
    e.summary,
    e.before ?? '',
    e.after ?? '',
  ].join('|');
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Registra una entrada en la bitácora. Cada entrada incluye el hash de la anterior,
 * de modo que modificar o borrar una fila directamente en la base de datos rompe la cadena
 * y se detecta con verifyAuditChain().
 *
 * Debe llamarse DENTRO de la misma transacción que el cambio auditado.
 */
export async function audit(tx: Tx, actor: Actor | null, entry: AuditEntry) {
  const last = await tx.auditLog.findFirst({ orderBy: { id: 'desc' }, select: { hash: true } });
  const prevHash = last?.hash ?? GENESIS;
  const createdAt = new Date();
  const before = canonical(entry.before);
  const after = canonical(entry.after);
  const data = {
    createdAt,
    userId: actor?.id ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    summary: entry.summary,
    before,
    after,
  };
  const hash = computeHash(prevHash, data);
  return tx.auditLog.create({
    data: {
      ...data,
      userName: actor?.name ?? null,
      userRole: actor?.role ?? null,
      ip: actor?.ip ?? null,
      prevHash,
      hash,
    },
  });
}

/** Recorre toda la bitácora y reporta la primera fila alterada o faltante. */
export async function verifyAuditChain() {
  const BATCH = 1000;
  let prevHash = GENESIS;
  let lastId = 0;
  let checked = 0;
  for (;;) {
    const rows = await prisma.auditLog.findMany({ where: { id: { gt: lastId } }, orderBy: { id: 'asc' }, take: BATCH });
    if (rows.length === 0) break;
    for (const r of rows) {
      if (r.prevHash !== prevHash) {
        return { ok: false, checked, brokenAtId: r.id, reason: 'Falta una entrada anterior o fue alterada (prevHash no coincide)' };
      }
      const expected = computeHash(prevHash, r);
      if (expected !== r.hash) {
        return { ok: false, checked, brokenAtId: r.id, reason: 'El contenido de la entrada fue modificado (hash no coincide)' };
      }
      prevHash = r.hash;
      lastId = r.id;
      checked++;
    }
  }
  return { ok: true, checked };
}

/** Auditoría fuera de una transacción de negocio (p. ej. inicio de sesión). Reintenta si la cadena choca. */
export async function auditNow(actor: Actor | null, entry: AuditEntry) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await prisma.$transaction(tx => audit(tx, actor, entry));
    } catch (e: any) {
      if (attempt === 3) throw e;
      await new Promise(r => setTimeout(r, 40 * (attempt + 1)));
    }
  }
}
