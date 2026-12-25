// Contador en memoria de intentos por clave (IP, correo...). Basta para un solo
// proceso PM2; si algun dia se corren varios, hay que moverlo a la base de datos.
export function createLimiter({ windowMs, max }: { windowMs: number; max: number }) {
  const hits = new Map<string, { count: number; reset: number }>();

  function current(key: string) {
    const h = hits.get(key);
    if (!h || h.reset < Date.now()) return undefined;
    return h;
  }

  // Limpieza periodica para que el mapa no crezca sin control
  setInterval(() => {
    const now = Date.now();
    for (const [k, h] of hits) if (h.reset < now) hits.delete(k);
  }, windowMs).unref();

  return {
    /** Suma un intento y dice si ya se paso del limite */
    hit(key: string): boolean {
      const h = current(key);
      if (!h) {
        hits.set(key, { count: 1, reset: Date.now() + windowMs });
        return max < 1;
      }
      h.count++;
      return h.count > max;
    },
    /** True si la clave ya agoto sus intentos (sin sumar uno nuevo) */
    blocked(key: string): boolean {
      const h = current(key);
      return !!h && h.count >= max;
    },
    /** Segundos que faltan para que la clave vuelva a tener intentos */
    retryAfter(key: string): number {
      const h = current(key);
      return h ? Math.ceil((h.reset - Date.now()) / 1000) : 0;
    },
    reset(key: string) {
      hits.delete(key);
    },
  };
}
