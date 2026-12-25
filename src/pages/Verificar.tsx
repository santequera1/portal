/**
 * Verificación pública de documentos (recibos, paz y salvo, estados de cuenta).
 * Página SIN sesión: se abre al escanear el QR impreso en el documento.
 * No usa el cliente `api` (redirige a /login en 401); usa fetch directo.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertTriangle, Ban, CheckCircle2, Clock, Loader2, Search, ShieldCheck, ShieldQuestion, XCircle,
} from "lucide-react";
import { formatCOP, formatDate, formatDateTime, methodLabel } from "@/lib/finance";

const BLUE = "#1565C0";
const BLUE_LIGHT = "#1E88E5";
const YELLOW = "#F9A825";
const MIN_CODE_LENGTH = 8;

interface VerifiedDocument {
  type: "RECIBO" | "PAZ Y SALVO" | "ESTADO DE CUENTA" | string;
  number: string;
  status: "VALID" | "VOIDED" | string;
  valid: boolean;
  date: string;
  /** Solo recibos */
  amount?: number;
  concept?: string;
  method?: string;
  voidedAt?: string | null;
  /** Solo certificados */
  scope?: "TOTAL" | "A_LA_FECHA" | null;
  balance?: number;
  student?: string;
  document?: string | null;
  organization?: string | null;
}

type VerifyResult =
  | { kind: "found"; doc: VerifiedDocument }
  | { kind: "not-found" }
  | { kind: "rate-limited"; message: string }
  | { kind: "invalid"; message: string };

const normalizeCode = (raw: string) => raw.toUpperCase().replace(/\s+/g, "");

async function verifyCode(code: string): Promise<VerifyResult> {
  const res = await fetch(`/api/public/verify/${encodeURIComponent(code)}`, { headers: { Accept: "application/json" } });
  const body = (await res.json().catch(() => ({}))) as Partial<VerifiedDocument> & { error?: string };
  if (res.ok) return { kind: "found", doc: body as VerifiedDocument };
  if (res.status === 404) return { kind: "not-found" };
  if (res.status === 429) return { kind: "rate-limited", message: body.error || "Demasiadas consultas. Intente en un minuto." };
  if (res.status === 400) return { kind: "invalid", message: body.error || "Código inválido" };
  throw new Error(body.error || "No fue posible consultar el documento. Intente de nuevo.");
}

// ------------------------------------------------------------------ UI pieces

function BrandHeader() {
  return (
    <header className="text-white" style={{ background: `linear-gradient(135deg, ${BLUE}, ${BLUE_LIGHT})` }}>
      <div className="mx-auto max-w-xl px-4 pt-6 pb-10 sm:pt-8">
        <img src="/logo-horizontal.png" alt="Logo de la institución" className="h-9 sm:h-11 w-auto" />
        <div className="mt-5 flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 shrink-0" style={{ color: YELLOW }} />
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Verificación de documentos</h1>
        </div>
        <p className="mt-1 text-sm text-blue-100">
          Compruebe que un recibo, paz y salvo o estado de cuenta fue emitido realmente por la institución.
        </p>
      </div>
      <div className="h-1.5" style={{ background: YELLOW }} />
    </header>
  );
}

function CodeForm({ initial, onSubmit, busy }: { initial: string; onSubmit: (code: string) => void; busy: boolean }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");

  useEffect(() => setValue(initial), [initial]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const code = normalizeCode(value);
    if (code.length < MIN_CODE_LENGTH) {
      setError(`El código debe tener al menos ${MIN_CODE_LENGTH} caracteres.`);
      return;
    }
    setError("");
    onSubmit(code);
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      <label htmlFor="verify-code" className="text-sm font-medium text-foreground">
        Código de verificación
      </label>
      <div className="flex gap-2">
        <Input
          id="verify-code"
          value={value}
          onChange={e => setValue(normalizeCode(e.target.value))}
          placeholder="Ej. 7KQ2M9XA4T"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          inputMode="text"
          className="h-12 font-mono text-lg tracking-widest uppercase"
          aria-invalid={!!error}
        />
        <Button type="submit" className="h-12 px-4 sm:px-6" disabled={busy} style={{ background: BLUE }}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5 sm:mr-2" />}
          <span className="hidden sm:inline">Verificar</span>
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : (
        <p className="text-xs text-muted-foreground">El código aparece debajo del QR del documento.</p>
      )}
    </form>
  );
}

function Field({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 py-2.5 border-b last:border-b-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <span className="text-xs uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className={`text-base font-medium text-foreground sm:text-right break-words ${mono ? "font-mono" : ""}`}>{children}</span>
    </div>
  );
}

function DocumentDetails({ doc }: { doc: VerifiedDocument }) {
  const isReceipt = doc.type === "RECIBO";
  return (
    <div className="px-5 py-2">
      <Field label="Tipo de documento">{doc.type}</Field>
      <Field label="Número" mono>{doc.number}</Field>
      <Field label={isReceipt ? "Fecha del pago" : "Fecha de expedición"}>{formatDateTime(doc.date)}</Field>
      {isReceipt && typeof doc.amount === "number" && (
        <Field label="Valor recibido" mono>{formatCOP(doc.amount)}</Field>
      )}
      {!isReceipt && typeof doc.balance === "number" && (
        <Field label="Saldo certificado" mono>{formatCOP(doc.balance)}</Field>
      )}
      {!isReceipt && doc.scope && (
        <Field label="Alcance">{doc.scope === "A_LA_FECHA" ? "A la fecha" : "Total"}</Field>
      )}
      {doc.student && <Field label="Estudiante">{doc.student}</Field>}
      {doc.document && <Field label="Documento" mono>{doc.document}</Field>}
      {doc.organization && <Field label="Institución">{doc.organization}</Field>}
      {isReceipt && doc.concept && <Field label="Concepto">{doc.concept}</Field>}
      {isReceipt && doc.method && <Field label="Medio de pago">{methodLabel(doc.method)}</Field>}
    </div>
  );
}

function StatusBanner({ tone, icon, title, subtitle }: { tone: "ok" | "bad" | "warn"; icon: ReactNode; title: string; subtitle?: ReactNode }) {
  const cls = {
    ok: "bg-green-600 text-white",
    bad: "bg-red-600 text-white",
    warn: "bg-amber-500 text-white",
  }[tone];
  return (
    <div className={`${cls} px-5 py-6 text-center`}>
      <div className="mx-auto mb-2 flex h-16 w-16 items-center justify-center rounded-full bg-white/20">{icon}</div>
      <p className="text-2xl sm:text-3xl font-black tracking-wide">{title}</p>
      {subtitle && <p className="mt-1 text-sm text-white/90">{subtitle}</p>}
    </div>
  );
}

function ResultCard({ result, code }: { result: VerifyResult; code: string }) {
  if (result.kind === "found") {
    const { doc } = result;
    if (doc.valid) {
      return (
        <div className="overflow-hidden rounded-2xl border bg-card shadow-lg">
          <StatusBanner
            tone="ok"
            icon={<CheckCircle2 className="h-10 w-10" />}
            title="DOCUMENTO VÁLIDO"
            subtitle="Este documento fue emitido por la institución y está vigente."
          />
          <DocumentDetails doc={doc} />
          <p className="border-t bg-muted/40 px-5 py-3 text-xs text-muted-foreground">
            Compare estos datos con el documento impreso. Si el valor, la fecha o el nombre no coinciden, el documento fue alterado.
          </p>
        </div>
      );
    }
    return (
      <div className="overflow-hidden rounded-2xl border border-red-200 bg-card shadow-lg">
        <StatusBanner
          tone="bad"
          icon={<Ban className="h-10 w-10" />}
          title="DOCUMENTO ANULADO"
          subtitle={doc.voidedAt ? `Anulado el ${formatDateTime(doc.voidedAt)}` : "Este documento ya no tiene validez."}
        />
        <DocumentDetails doc={doc} />
        <p className="border-t bg-red-50 px-5 py-3 text-sm text-red-800">
          Este documento existió pero fue anulado. No lo acepte como soporte de pago. Comuníquese con la institución.
        </p>
      </div>
    );
  }

  if (result.kind === "not-found") {
    return (
      <div className="overflow-hidden rounded-2xl border border-red-200 bg-card shadow-lg">
        <StatusBanner tone="bad" icon={<XCircle className="h-10 w-10" />} title="NO EXISTE" />
        <div className="space-y-2 px-5 py-4 text-center">
          <p className="text-base font-semibold text-red-700">Este documento podría ser falso.</p>
          <p className="text-sm text-muted-foreground">
            No hay ningún documento con el código <span className="font-mono font-semibold text-foreground">{code}</span>.
            Comuníquese con la institución antes de aceptarlo.
          </p>
        </div>
      </div>
    );
  }

  if (result.kind === "rate-limited") {
    return (
      <div className="overflow-hidden rounded-2xl border border-amber-200 bg-card shadow-lg">
        <StatusBanner tone="warn" icon={<Clock className="h-10 w-10" />} title="Demasiadas consultas" subtitle={result.message} />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-amber-200 bg-card shadow-lg">
      <StatusBanner tone="warn" icon={<AlertTriangle className="h-10 w-10" />} title="Código inválido" subtitle="Revise que lo haya escrito completo, sin espacios." />
    </div>
  );
}

function HowItWorks() {
  return (
    <div className="rounded-2xl border bg-card p-5 text-sm text-muted-foreground space-y-2">
      <p className="flex items-center gap-2 font-semibold text-foreground">
        <ShieldQuestion className="h-4 w-4" style={{ color: BLUE }} /> ¿Cómo funciona?
      </p>
      <p>Cada recibo y certificado oficial lleva un código QR único. Al escanearlo, esta página consulta directamente los registros de la institución.</p>
      <p>
        Si el resultado es <b className="text-green-700">VÁLIDO</b>, el pago quedó registrado. Si dice <b className="text-red-700">ANULADO</b> o{" "}
        <b className="text-red-700">NO EXISTE</b>, no acepte el documento y comuníquese con la institución.
      </p>
      <p className="font-medium text-foreground">Exija siempre su recibo con código QR al realizar un pago.</p>
    </div>
  );
}

// ------------------------------------------------------------------ Page

export default function Verificar() {
  const params = useParams<{ code?: string }>();
  const navigate = useNavigate();
  const code = normalizeCode(params.code || "");
  const hasCode = code.length > 0;

  const { data, isFetching, isError, error, refetch } = useQuery({
    queryKey: ["public-verify", code],
    queryFn: () => verifyCode(code),
    enabled: hasCode,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });

  useEffect(() => {
    document.title = hasCode ? `Verificación ${code}` : "Verificación de documentos";
  }, [code, hasCode]);

  const go = (c: string) => {
    if (c === code) refetch();
    else navigate(`/verificar/${c}`);
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <BrandHeader />
      <main className="mx-auto -mt-6 max-w-xl space-y-4 px-4 pb-10">
        <div className="rounded-2xl border bg-card p-5 shadow-md">
          <CodeForm initial={code} onSubmit={go} busy={isFetching} />
        </div>

        {hasCode && (
          <>
            {isFetching && !data ? (
              <div className="overflow-hidden rounded-2xl border bg-card shadow-lg">
                <Skeleton className="h-36 w-full rounded-none" />
                <div className="space-y-3 p-5">
                  {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-5 w-full" />)}
                </div>
              </div>
            ) : isError ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-center space-y-3">
                <AlertTriangle className="mx-auto h-8 w-8 text-amber-600" />
                <p className="font-semibold text-amber-900">No pudimos consultar el documento</p>
                <p className="text-sm text-amber-800">{(error as Error)?.message || "Revise su conexión a internet."}</p>
                <Button variant="outline" onClick={() => refetch()}>Reintentar</Button>
              </div>
            ) : data ? (
              <div className={isFetching ? "opacity-60 transition-opacity" : "transition-opacity"}>
                <ResultCard result={data} code={code} />
              </div>
            ) : null}
          </>
        )}

        <HowItWorks />

        <p className="text-center text-xs text-muted-foreground">
          Consulta realizada el {formatDate(new Date(), { year: "numeric", month: "long", day: "numeric" })} ·{" "}
          <Link to="/login" className="underline underline-offset-2">Acceso para personal</Link>
        </p>
      </main>
    </div>
  );
}
