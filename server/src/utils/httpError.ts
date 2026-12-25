import { Response } from 'express';

/** Error de negocio con código HTTP. Los servicios lo lanzan y los controladores lo traducen. */
export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export function sendError(res: Response, error: unknown, fallback: string) {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ error: error.message, ...(error.details ? { details: error.details } : {}) });
  }
  console.error(fallback, error);
  return res.status(500).json({ error: fallback });
}

export function toInt(value: unknown, field = 'id'): number {
  const n = typeof value === 'number' ? value : parseInt(String(value), 10);
  if (!Number.isFinite(n)) throw new HttpError(400, `${field} invalido`);
  return n;
}

/** COP sin decimales: redondea al peso */
export function toPesos(value: unknown, field = 'monto'): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) throw new HttpError(400, `${field} invalido`);
  return Math.round(n);
}

export function formatCOP(n: number): string {
  return '$' + Math.round(n).toLocaleString('es-CO');
}
