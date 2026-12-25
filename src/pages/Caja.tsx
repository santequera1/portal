/**
 * Caja (ventanilla de cobro).
 *
 * Flujo antifraude: abrir caja con base → cobrar (cada cobro genera recibo numerado) →
 * arqueo ciego al cerrar → revisión del cierre por otra persona.
 * Los pagos nunca se borran: solo se solicita su anulación, que aprueba otro administrador.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle, Ban, Banknote, Calculator, CheckCircle2, ChevronLeft, ChevronRight, ClipboardCheck, CreditCard,
  Eye, FileCheck, Landmark, Loader2, Lock, Printer, ReceiptText, RefreshCw, ShieldCheck, Unlock, Wallet,
} from "lucide-react";
import { MainLayout } from "@/components/layout/MainLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { StudentPicker } from "@/components/finance/StudentPicker";
import { AttachmentPicker } from "@/components/finance/AttachmentPicker";
import { ReasonDialog } from "@/components/finance/ReasonDialog";
import { ReceiptDialog } from "@/components/finance/ReceiptDialog";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganization } from "@/contexts/OrganizationContext";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/services/api";
import { cn } from "@/lib/utils";
import {
  useCurrentCash, useOpenCash, useCloseCash, useCashSessions, useCashSession, useReviewCash,
  useRegisterPayment, useRequestVoidPayment, useStatement, checkReference,
} from "@/hooks/useFinanceOps";
import {
  BANKS, CASH_STATUS, FEE_STATUS, can, escapeHtml, formatCOP, formatDate, formatDateTime, methodLabel,
  openPrintWindow, orgHeader, printHtml, studentFullName,
} from "@/lib/finance";
import type { Attachment, CashSession, CashTotals, Fee, Payment, Student } from "@/types";

// ============================================================================ Tipos y utilidades

type Method = "CASH" | "TRANSFER" | "CARD" | "CHECK" | "BALANCE";

interface LineState {
  checked: boolean;
  amount: number | null;
}

interface ExpenseRow {
  id: number;
  description?: string | null;
  category?: string | null;
  amount: number;
  paymentMethod?: string | null;
  date: string;
  status?: string | null;
}

type Denominations = Record<string, number>;

interface ArqueoData {
  sessionId: number;
  cashier: string;
  orgName?: string | null;
  status: CashSession["status"];
  openedAt: string;
  closedAt?: string | null;
  openingAmount: number;
  openingNotes?: string | null;
  byMethod: Record<string, number>;
  cashExpenses: number;
  payments: Payment[];
  expected: number | null;
  declared: number | null;
  difference: number | null;
  notes?: string | null;
  denominations?: Denominations | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
}

interface CloseOutcome {
  data: ArqueoData;
}

const DENOMS: Array<{ key: string; label: string; value: number; kind: "billete" | "moneda" }> = [
  { key: "B100000", label: "100.000", value: 100000, kind: "billete" },
  { key: "B50000", label: "50.000", value: 50000, kind: "billete" },
  { key: "B20000", label: "20.000", value: 20000, kind: "billete" },
  { key: "B10000", label: "10.000", value: 10000, kind: "billete" },
  { key: "B5000", label: "5.000", value: 5000, kind: "billete" },
  { key: "B2000", label: "2.000", value: 2000, kind: "billete" },
  { key: "B1000", label: "1.000", value: 1000, kind: "billete" },
  { key: "M1000", label: "1.000", value: 1000, kind: "moneda" },
  { key: "M500", label: "500", value: 500, kind: "moneda" },
  { key: "M200", label: "200", value: 200, kind: "moneda" },
  { key: "M100", label: "100", value: 100, kind: "moneda" },
  { key: "M50", label: "50", value: 50, kind: "moneda" },
];

const METHOD_OPTIONS: Array<{ value: Method; label: string; icon: typeof Banknote }> = [
  { value: "CASH", label: "Efectivo", icon: Banknote },
  { value: "TRANSFER", label: "Transferencia / consignación", icon: Landmark },
  { value: "CARD", label: "Tarjeta", icon: CreditCard },
  { value: "CHECK", label: "Cheque", icon: FileCheck },
  { value: "BALANCE", label: "Usar saldo a favor", icon: Wallet },
];

const isNonCash = (m: Method) => m === "TRANSFER" || m === "CARD" || m === "CHECK";
const needsBank = (m: Method) => m === "TRANSFER" || m === "CHECK";
const needsAttachment = (m: Method) => m === "TRANSFER" || m === "CHECK";

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Error inesperado");

const formatTime = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" }) : "—";

const sum = (values: number[]) => values.reduce((s, v) => s + v, 0);

function feeBalance(f: Fee): number {
  if (typeof f.balance === "number") return f.balance;
  const net = f.netAmount ?? f.amount - (f.discount ?? 0);
  return Math.max(0, net - (f.totalPaid ?? 0));
}

function feeLabel(f: Fee): string {
  const base = f.description || f.feeType?.name || "Cuota";
  return f.installmentNumber && !base.includes("/") ? `${base} #${f.installmentNumber}` : base;
}

function isOverdue(f: Fee): boolean {
  if (f.status === "OVERDUE") return true;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(f.dueDate) < today;
}

function parseTotalsByMethod(v: CashSession["totalsByMethod"]): Record<string, number> | null {
  if (!v) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as Record<string, number>;
    } catch {
      return null;
    }
  }
  return v;
}

function useDebounced<T>(value: T, ms = 450): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ============================================================================ Impresión del arqueo

function printArqueo(d: ArqueoData) {
  const h = orgHeader(d.orgName);
  const money = (v: number | null | undefined) => (v === null || v === undefined ? "—" : escapeHtml(formatCOP(v)));
  const methodEntries = Object.entries(d.byMethod).filter(([, v]) => v);
  const totalCollected = sum(methodEntries.map(([, v]) => v));
  const methodRows = methodEntries.length
    ? methodEntries.map(([m, v]) => `<tr><td>${escapeHtml(methodLabel(m))}</td><td class="num">${money(v)}</td></tr>`).join("")
    : `<tr><td colspan="2" class="muted">Sin cobros</td></tr>`;
  const payRows = d.payments.length
    ? d.payments
        .map(
          p => `<tr class="${p.status === "VOIDED" ? "voided" : ""}">
      <td>${escapeHtml(formatTime(p.paidAt))}</td>
      <td>${escapeHtml(p.receipt?.receiptNumber || "—")}</td>
      <td>${escapeHtml(studentFullName(p.student))}</td>
      <td>${escapeHtml(methodLabel(p.method))}${p.reference ? ` · ${escapeHtml(p.reference)}` : ""}</td>
      <td class="num">${money(p.amount)}</td>
      <td>${p.status === "VOIDED" ? "ANULADO" : ""}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="6" class="muted">No hubo cobros en esta caja</td></tr>`;
  const denomEntries = d.denominations ? DENOMS.filter(x => (d.denominations?.[x.key] ?? 0) > 0) : [];
  const denomTable = denomEntries.length
    ? `<h3>Conteo por denominación</h3><table><thead><tr><th>Denominación</th><th class="num">Cantidad</th><th class="num">Subtotal</th></tr></thead><tbody>
      ${denomEntries
        .map(x => {
          const q = d.denominations?.[x.key] ?? 0;
          return `<tr><td>${x.kind === "billete" ? "Billete" : "Moneda"} $${x.label}</td><td class="num">${q}</td><td class="num">${money(q * x.value)}</td></tr>`;
        })
        .join("")}</tbody></table>`
    : "";
  const diffClass = d.difference ? "bad" : "ok";
  const body = `
  <div class="head">
    <div>
      <div class="org">${escapeHtml(h.name.toUpperCase())}</div>
      ${h.subtitle ? `<div class="muted">${escapeHtml(h.subtitle)}</div>` : ""}
      <div class="muted">${escapeHtml(h.city)}</div>
    </div>
    <div class="title">ARQUEO DE CAJA<br><b>#${d.sessionId}</b></div>
  </div>
  <table class="info">
    <tr><td class="l">Cajero(a)</td><td>${escapeHtml(d.cashier)}</td><td class="l">Estado</td><td>${escapeHtml(CASH_STATUS[d.status]?.label || d.status)}</td></tr>
    <tr><td class="l">Apertura</td><td>${escapeHtml(formatDateTime(d.openedAt))}</td><td class="l">Cierre</td><td>${escapeHtml(formatDateTime(d.closedAt))}</td></tr>
    <tr><td class="l">Base de caja</td><td>${money(d.openingAmount)}</td><td class="l">Egresos en efectivo</td><td>${money(d.cashExpenses)}</td></tr>
    ${d.openingNotes ? `<tr><td class="l">Notas de apertura</td><td colspan="3">${escapeHtml(d.openingNotes)}</td></tr>` : ""}
  </table>
  <div class="cols">
    <div>
      <h3>Recaudo por medio de pago</h3>
      <table><tbody>${methodRows}<tr class="tot"><td>Total recaudado</td><td class="num">${money(totalCollected)}</td></tr></tbody></table>
    </div>
    <div>
      <h3>Efectivo</h3>
      <table><tbody>
        <tr><td>Esperado (base + efectivo − egresos)</td><td class="num">${money(d.expected)}</td></tr>
        <tr><td>Declarado (contado)</td><td class="num">${money(d.declared)}</td></tr>
        <tr class="tot ${diffClass}"><td>Diferencia</td><td class="num">${money(d.difference)}</td></tr>
      </tbody></table>
    </div>
  </div>
  ${denomTable}
  <h3>Cobros de la caja (${d.payments.length})</h3>
  <table><thead><tr><th>Hora</th><th>Recibo</th><th>Estudiante</th><th>Medio</th><th class="num">Valor</th><th>Estado</th></tr></thead><tbody>${payRows}</tbody></table>
  ${d.notes ? `<h3>Observaciones del cierre</h3><p class="notes">${escapeHtml(d.notes)}</p>` : ""}
  ${d.reviewedBy ? `<h3>Revisión</h3><p class="notes">Revisada por ${escapeHtml(d.reviewedBy)} el ${escapeHtml(formatDateTime(d.reviewedAt))}${d.reviewNotes ? ` — ${escapeHtml(d.reviewNotes)}` : ""}</p>` : ""}
  <div class="sigs">
    <div class="sig"><div class="line"></div>Entrega: ${escapeHtml(d.cashier)}</div>
    <div class="sig"><div class="line"></div>Recibe / revisa</div>
  </div>
  <p class="muted foot">Impreso ${escapeHtml(formatDateTime(new Date()))}</p>`;
  const css = `
  body { padding: 4mm; font-size: 11px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1565C0; padding-bottom: 6px; margin-bottom: 8px; }
  .org { font-weight: 700; font-size: 14px; color: #0D47A1; }
  .title { text-align: right; font-size: 12px; color: #0D47A1; }
  h3 { font-size: 11px; margin: 12px 0 4px; color: #0D47A1; text-transform: uppercase; letter-spacing: .04em; }
  table.info td { font-size: 11px; border: none; padding: 2px 6px; }
  table.info td.l { color: #666; width: 18%; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  tr.tot td { font-weight: 700; border-top: 1px solid #333; }
  tr.bad td { color: #c62828; }
  tr.ok td { color: #2e7d32; }
  tr.voided td { color: #999; text-decoration: line-through; }
  .notes { font-size: 11px; white-space: pre-wrap; border: 1px solid #ddd; padding: 6px; border-radius: 4px; }
  .sigs { display: flex; justify-content: space-around; margin-top: 48px; }
  .sig { width: 220px; text-align: center; font-size: 10px; color: #444; }
  .sig .line { border-top: 1px solid #333; margin-bottom: 4px; }
  .foot { margin-top: 16px; font-size: 9px; text-align: right; }`;
  const win = openPrintWindow();
  printHtml(`Arqueo de caja #${d.sessionId}`, body, css, win);
}

// ============================================================================ Componentes pequeños

/** Campo de pesos sin decimales con separador de miles */
function PesoInput({
  value, onChange, id, placeholder = "0", className, disabled, autoFocus, max,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  id?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  max?: number;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        value={value === null ? "" : value.toLocaleString("es-CO")}
        onChange={e => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, 12);
          if (!digits) {
            onChange(null);
            return;
          }
          let n = parseInt(digits, 10);
          if (max !== undefined) n = Math.min(n, max);
          onChange(n);
        }}
        className={cn("pl-7 text-right font-mono", className)}
      />
    </div>
  );
}

function StatCard({ label, value, hint, icon: Icon, tone = "primary" }: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon: typeof Banknote;
  tone?: "primary" | "success" | "warning" | "destructive";
}) {
  const toneCls = {
    primary: "bg-primary/10 text-primary",
    success: "bg-success/10 text-success",
    warning: "bg-warning/10 text-warning",
    destructive: "bg-destructive/10 text-destructive",
  }[tone];
  return (
    <div className="stat-card !p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-1 text-xl font-bold font-mono text-foreground truncate">{value}</p>
        </div>
        <div className={cn("w-9 h-9 shrink-0 rounded-lg flex items-center justify-center", toneCls)}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
      {hint && <div className="mt-2 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

function DifferenceValue({ value, className }: { value: number | null | undefined; className?: string }) {
  if (value === null || value === undefined) return <span className={cn("font-mono text-muted-foreground", className)}>—</span>;
  return (
    <span className={cn("font-mono font-semibold", value === 0 ? "text-success" : "text-destructive", className)}>
      {value > 0 ? "+" : ""}
      {formatCOP(value)}
      {value !== 0 && <span className="ml-1 text-xs font-normal">({value > 0 ? "sobrante" : "faltante"})</span>}
    </span>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>No se pudo cargar la información</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center gap-3">
        {message}
        {onRetry && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RefreshCw className="w-4 h-4 mr-2" /> Reintentar
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

function PaymentStatusBadge({ p }: { p: Payment }) {
  return p.status === "VOIDED" ? (
    <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20">ANULADO</Badge>
  ) : (
    <Badge variant="outline" className="bg-success/10 text-success border-success/20">Vigente</Badge>
  );
}

// ============================================================================ Abrir caja

function OpenCashCard() {
  const { toast } = useToast();
  const { organizations, selectedOrgId } = useOrganization();
  const openCash = useOpenCash();
  const [base, setBase] = useState<number | null>(null);
  const [orgChoice, setOrgChoice] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const orgValue = orgChoice ?? (selectedOrgId ? String(selectedOrgId) : "none");

  const submit = () => {
    if (base === null) {
      toast({ variant: "destructive", title: "Falta la base", description: "Escriba el efectivo con el que inicia la caja (puede ser $0)." });
      return;
    }
    openCash.mutate(
      { openingAmount: base, organizationId: orgValue === "none" ? null : Number(orgValue), notes: notes.trim() || undefined },
      {
        onSuccess: () => toast({ title: "Caja abierta", description: `Base de caja: ${formatCOP(base)}. Ya puede registrar cobros.` }),
        onError: e => toast({ variant: "destructive", title: "No se pudo abrir la caja", description: errorMessage(e) }),
      },
    );
  };

  return (
    <Card className="border-primary/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Unlock className="w-5 h-5 text-primary" /> Abrir caja</CardTitle>
        <CardDescription>
          Para recibir pagos debe tener una caja abierta. Cuente el efectivo con el que inicia (base) antes de abrir.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="base">Base de caja</Label>
            <PesoInput id="base" value={base} onChange={setBase} autoFocus />
            <p className="text-xs text-muted-foreground">Efectivo en el cajón al iniciar. Se suma al efectivo esperado del cierre.</p>
          </div>
          <div className="space-y-2">
            <Label>Institución</Label>
            <Select value={orgValue} onValueChange={setOrgChoice}>
              <SelectTrigger><SelectValue placeholder="Seleccione" /></SelectTrigger>
              <SelectContent>
                {organizations.map(o => (
                  <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
                ))}
                <SelectItem value="none">Todas / sin especificar</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">La búsqueda de estudiantes se limita a esta institución.</p>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="open-notes">Observaciones (opcional)</Label>
          <Textarea id="open-notes" rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Ej.: base entregada por coordinación" />
        </div>
        <Button size="lg" onClick={submit} disabled={openCash.isPending}>
          {openCash.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Unlock className="w-4 h-4 mr-2" />}
          Abrir caja
        </Button>
      </CardContent>
    </Card>
  );
}

// ============================================================================ Listado de cajas

function SessionsTable({ sessions, showCashier, onOpen }: { sessions: CashSession[]; showCashier?: boolean; onOpen: (id: number) => void }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/50">
            <TableHead>Caja</TableHead>
            {showCashier && <TableHead>Cajero(a)</TableHead>}
            <TableHead>Apertura</TableHead>
            <TableHead>Cierre</TableHead>
            <TableHead className="text-right">Cobros</TableHead>
            <TableHead className="text-right">Esperado</TableHead>
            <TableHead className="text-right">Declarado</TableHead>
            <TableHead className="text-right">Diferencia</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sessions.map(s => (
            <TableRow
              key={s.id}
              className={cn("cursor-pointer", s.difference ? "bg-destructive/5 hover:bg-destructive/10" : "")}
              onClick={() => onOpen(s.id)}
            >
              <TableCell className="font-mono">#{s.id}<div className="text-xs text-muted-foreground font-sans">{s.organization?.name || ""}</div></TableCell>
              {showCashier && <TableCell className="font-medium">{s.user?.name || "—"}</TableCell>}
              <TableCell className="whitespace-nowrap text-sm">{formatDateTime(s.openedAt)}</TableCell>
              <TableCell className="whitespace-nowrap text-sm">{formatDateTime(s.closedAt)}</TableCell>
              <TableCell className="text-right">{s._count?.payments ?? "—"}</TableCell>
              <TableCell className="text-right font-mono">{s.expectedCash === null || s.expectedCash === undefined ? "—" : formatCOP(s.expectedCash)}</TableCell>
              <TableCell className="text-right font-mono">{s.declaredCash === null || s.declaredCash === undefined ? "—" : formatCOP(s.declaredCash)}</TableCell>
              <TableCell className="text-right"><DifferenceValue value={s.difference} /></TableCell>
              <TableCell>
                <Badge variant="outline" className={CASH_STATUS[s.status]?.className}>{CASH_STATUS[s.status]?.label || s.status}</Badge>
              </TableCell>
              <TableCell>
                <Button size="sm" variant="ghost" onClick={e => { e.stopPropagation(); onOpen(s.id); }}>
                  <Eye className="w-4 h-4" />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function RecentSessions({ userId }: { userId: number }) {
  const q = useCashSessions({ userId });
  const [openId, setOpenId] = useState<number | null>(null);
  const sessions = (q.data?.sessions ?? []).slice(0, 10);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Mis cierres recientes</CardTitle>
        <CardDescription>Abra un cierre para ver el detalle o reimprimir el arqueo.</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : sessions.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">Todavía no tiene cajas registradas.</p>
        ) : (
          <SessionsTable sessions={sessions} onOpen={setOpenId} />
        )}
      </CardContent>
      <SessionDetailDialog id={openId} onOpenChange={o => !o && setOpenId(null)} />
    </Card>
  );
}

// ============================================================================ Encabezado de caja abierta

function SessionHeader({ session, totals, onClose }: { session: CashSession; totals: CashTotals; onClose: () => void }) {
  const methods = Object.entries(totals.byMethod).filter(([, v]) => v);
  return (
    <Card className="border-success/30">
      <CardContent className="pt-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className={CASH_STATUS.OPEN.className}>Caja abierta #{session.id}</Badge>
              {session.organization?.name && <span className="text-sm text-muted-foreground">{session.organization.name}</span>}
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              Abierta {formatDateTime(session.openedAt)} · Base {formatCOP(session.openingAmount)}
            </p>
          </div>
          <Button variant="outline" size="lg" className="border-destructive/40 text-destructive hover:bg-destructive/10" onClick={onClose}>
            <Lock className="w-4 h-4 mr-2" /> Cerrar caja
          </Button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard
            label="Total recaudado"
            value={formatCOP(totals.totalCollected)}
            icon={ReceiptText}
            hint={`${totals.paymentsCount} cobro${totals.paymentsCount === 1 ? "" : "s"} vigente${totals.paymentsCount === 1 ? "" : "s"}`}
          />
          <StatCard
            label="Efectivo esperado en caja"
            value={formatCOP(totals.expectedCash)}
            icon={Banknote}
            tone="success"
            hint={`Base ${formatCOP(session.openingAmount)} + efectivo ${formatCOP(totals.cashIn)}${totals.cashExpenses ? ` − egresos ${formatCOP(totals.cashExpenses)}` : ""}`}
          />
          <StatCard
            label="Por medio de pago"
            value={methods.length ? `${methods.length} medio${methods.length === 1 ? "" : "s"}` : "—"}
            icon={Wallet}
            hint={
              methods.length ? (
                <ul className="space-y-0.5">
                  {methods.map(([m, v]) => (
                    <li key={m} className="flex justify-between gap-2"><span>{methodLabel(m)}</span><span className="font-mono">{formatCOP(v)}</span></li>
                  ))}
                </ul>
              ) : "Sin cobros todavía"
            }
          />
          <StatCard
            label="Anulados"
            value={totals.voidedCount}
            icon={Ban}
            tone={totals.voidedCount ? "destructive" : "warning"}
            hint="Pagos de esta caja anulados con aprobación"
          />
        </div>
      </CardContent>
    </Card>
  );
}

// ============================================================================ Cobrar

function ChargePanel({ session }: { session: CashSession }) {
  const { toast } = useToast();
  const [student, setStudent] = useState<Student | null>(null);
  const [preselectFeeId, setPreselectFeeId] = useState<number | null>(null);
  const [receiptPaymentId, setReceiptPaymentId] = useState<number | null>(null);

  // Enlace directo: /caja?studentId=123&feeId=456 (desde Finanzas o la ficha del estudiante).
  // Los parámetros se conservan en la URL mientras la caja esté cerrada y se consumen aquí, una sola vez.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkStudentId = Number(searchParams.get("studentId")) || null;
  const linkFeeId = Number(searchParams.get("feeId")) || null;
  const linkQ = useQuery({
    queryKey: ["student", "caja-link", linkStudentId],
    queryFn: () => api.get<Student>(`/students/${linkStudentId}`),
    enabled: !!linkStudentId,
  });
  useEffect(() => {
    if (!linkStudentId || (!linkQ.data && !linkQ.isError)) return;
    if (linkQ.data) {
      setStudent(linkQ.data);
      setPreselectFeeId(linkFeeId);
    } else {
      toast({ variant: "destructive", title: "No se pudo cargar el estudiante del enlace", description: errorMessage(linkQ.error) });
    }
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete("studentId");
      next.delete("feeId");
      return next;
    }, { replace: true });
  }, [linkStudentId, linkFeeId, linkQ.data, linkQ.isError, linkQ.error, setSearchParams, toast]);

  const pickStudent = (s: Student | null) => {
    setStudent(s);
    setPreselectFeeId(null);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Banknote className="w-5 h-5 text-primary" /> Cobrar</CardTitle>
        <CardDescription>
          Busque al estudiante, seleccione las cuotas y registre el pago. Todo pago genera un recibo numerado que debe entregarse impreso.
          {session.organization?.name && <> Buscando en: <b>{session.organization.name}</b>.</>}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <StudentPicker value={student} onChange={pickStudent} organizationId={session.organizationId ?? undefined} autoFocus={!linkStudentId} />
        {student ? (
          <StudentCharge
            key={student.id}
            student={student}
            initialFeeId={preselectFeeId}
            onPaid={paymentId => {
              pickStudent(null);
              setReceiptPaymentId(paymentId);
            }}
          />
        ) : linkStudentId && linkQ.isLoading ? (
          <p className="text-sm text-muted-foreground py-6 text-center flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Cargando estudiante…
          </p>
        ) : (
          <p className="text-sm text-muted-foreground py-6 text-center border border-dashed rounded-lg">
            Escriba al menos 2 letras del nombre, documento o matrícula del estudiante.
          </p>
        )}
      </CardContent>
      <ReceiptDialog paymentId={receiptPaymentId} open={!!receiptPaymentId} onOpenChange={o => !o && setReceiptPaymentId(null)} />
    </Card>
  );
}

function StudentCharge({ student, initialFeeId, onPaid }: { student: Student; initialFeeId?: number | null; onPaid: (paymentId: number) => void }) {
  const { toast } = useToast();
  const statementQ = useStatement(student.id);
  const feesQ = useQuery({
    queryKey: ["fees", "caja", student.id],
    queryFn: () => api.get<{ fees: Fee[] }>(`/fees?studentId=${student.id}&status=UNPAID&limit=200`),
  });
  const fees = useMemo(
    () =>
      (feesQ.data?.fees ?? [])
        .filter(f => f.status !== "VOIDED" && feeBalance(f) > 0)
        .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime() || a.id - b.id),
    [feesQ.data],
  );
  const credit = statementQ.data?.totals.credit ?? 0;
  const st = statementQ.data?.student;

  const [lines, setLines] = useState<Record<number, LineState>>({});
  const [received, setReceived] = useState<number | null>(null);
  const [leaveCredit, setLeaveCredit] = useState(false);
  const [method, setMethod] = useState<Method>("CASH");
  const [bank, setBank] = useState("");
  const [reference, setReference] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [cashGiven, setCashGiven] = useState<number | null>(null);
  const [payerName, setPayerName] = useState(student.acudienteNombre || "");
  const [payerTouched, setPayerTouched] = useState(false);
  const [payerDocument, setPayerDocument] = useState("");
  const [notes, setNotes] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const register = useRegisterPayment();
  const [feeLinkApplied, setFeeLinkApplied] = useState(false);

  // Enlace con feeId: preseleccionar solo esa cuota por su saldo completo
  useEffect(() => {
    if (!initialFeeId || feeLinkApplied || !feesQ.data) return;
    setFeeLinkApplied(true);
    const fee = fees.find(f => f.id === initialFeeId);
    if (fee) setLines({ [fee.id]: { checked: true, amount: feeBalance(fee) } });
    else toast({ title: "Cuota no disponible", description: "La cuota del enlace ya está pagada o anulada. Revise las cuotas pendientes." });
  }, [initialFeeId, feeLinkApplied, feesQ.data, fees, toast]);

  // El buscador no siempre trae el acudiente: se completa con el estado de cuenta
  useEffect(() => {
    if (!payerTouched && !payerName && st?.acudienteNombre) setPayerName(st.acudienteNombre);
  }, [st?.acudienteNombre, payerTouched, payerName]);

  // Referencia duplicada: alerta temprana mientras se escribe
  const refTrim = reference.trim();
  const debRef = useDebounced(refTrim);
  const refCheck = useQuery({
    queryKey: ["payments", "check-reference", method, debRef],
    queryFn: () => checkReference(method, debRef),
    enabled: isNonCash(method) && debRef.length >= 3,
  });
  const duplicate = isNonCash(method) && debRef === refTrim && debRef.length >= 3 ? refCheck.data?.duplicate ?? null : null;

  const lineOf = (f: Fee): LineState => lines[f.id] ?? { checked: false, amount: feeBalance(f) };
  const selected = fees.filter(f => lineOf(f).checked).map(f => ({ fee: f, amount: lineOf(f).amount ?? 0 }));
  const allocated = sum(selected.map(l => l.amount));
  const remainder = received !== null ? received - allocated : 0;
  const creditAmount = method !== "BALANCE" && leaveCredit && remainder > 0 ? remainder : 0;
  const total = allocated + creditAmount;
  const totalDebt = sum(fees.map(feeBalance));

  const distribute = (amount: number | null) => {
    setReceived(amount);
    if (amount === null) return;
    let rest = amount;
    const next: Record<number, LineState> = {};
    for (const f of fees) {
      const bal = feeBalance(f);
      if (rest <= 0) next[f.id] = { checked: false, amount: bal };
      else {
        const a = Math.min(bal, rest);
        next[f.id] = { checked: true, amount: a };
        rest -= a;
      }
    }
    setLines(next);
  };

  const setLine = (f: Fee, patch: Partial<LineState>) =>
    setLines(prev => ({ ...prev, [f.id]: { ...lineOf(f), ...patch } }));

  const toggleAll = (checked: boolean) => {
    const next: Record<number, LineState> = {};
    for (const f of fees) next[f.id] = { checked, amount: feeBalance(f) };
    setLines(next);
    if (received !== null && checked) setReceived(null);
  };

  // ---------------------------------------------------------------- validación
  const errors: string[] = [];
  if (selected.length === 0 && creditAmount === 0) errors.push("Seleccione al menos una cuota o escriba el monto recibido.");
  for (const l of selected) {
    if (l.amount <= 0) errors.push(`Escriba el valor a abonar a "${feeLabel(l.fee)}" o desmárquela.`);
  }
  if (received !== null) {
    if (allocated > received) errors.push(`Las cuotas seleccionadas (${formatCOP(allocated)}) suman más que el monto recibido (${formatCOP(received)}).`);
    else if (remainder > 0 && creditAmount === 0) {
      errors.push(
        method === "BALANCE"
          ? `Sobran ${formatCOP(remainder)}: con saldo a favor solo se pueden pagar cuotas.`
          : `Sobran ${formatCOP(remainder)}: marque "Dejar como saldo a favor" o ajuste el monto. No se puede recibir más de lo adeudado.`,
      );
    }
  }
  if (method === "BALANCE" && total > credit) errors.push(`El saldo a favor disponible es ${formatCOP(credit)}.`);
  if (isNonCash(method)) {
    if (needsBank(method) && !bank) errors.push("Seleccione el banco o billetera de origen.");
    if (!refTrim) errors.push("Escriba la referencia / número del comprobante.");
    if (duplicate) errors.push("La referencia ya fue usada en otro pago. Un comprobante no puede registrarse dos veces.");
  }
  if (needsAttachment(method) && attachments.length === 0) errors.push("Adjunte la foto del comprobante (transferencia, consignación o cheque).");
  if (method !== "BALANCE" && payerName.trim().length < 3) errors.push("Escriba el nombre de quien entrega el dinero.");

  const dupAttachments = attachments.filter(a => a.duplicateWarning);
  const change = method === "CASH" && cashGiven !== null ? cashGiven - total : null;

  const submit = () =>
    register.mutate(
      {
        studentId: student.id,
        allocations: selected.filter(l => l.amount > 0).map(l => ({ feeId: l.fee.id, amount: l.amount })),
        creditAmount: creditAmount || undefined,
        method,
        bank: isNonCash(method) && bank ? bank : undefined,
        reference: isNonCash(method) ? refTrim : undefined,
        payerName: method !== "BALANCE" ? payerName.trim() || undefined : undefined,
        payerDocument: payerDocument.trim() || undefined,
        notes: notes.trim() || undefined,
        attachmentIds: attachments.length ? attachments.map(a => a.id) : undefined,
      },
      {
        onSuccess: res => {
          setConfirmOpen(false);
          toast({
            title: `Pago registrado — Recibo ${res.receipt?.receiptNumber ?? ""}`,
            description: `${formatCOP(res.amount)} de ${studentFullName(student)}. Imprima el recibo y entregue la copia al acudiente.`,
          });
          onPaid(res.id);
        },
        onError: e => toast({ variant: "destructive", title: "No se registró el pago", description: errorMessage(e) }),
      },
    );

  const methodOptions = METHOD_OPTIONS.filter(o => o.value !== "BALANCE" || credit > 0 || method === "BALANCE");

  return (
    <div className="space-y-5">
      {/* Resumen del estudiante */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Programa / institución</p>
          <p className="text-sm font-medium truncate">{st?.class?.name || "—"}</p>
          <p className="text-xs text-muted-foreground truncate">{st?.organization?.name || ""}</p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Vencido a la fecha</p>
          {statementQ.isLoading ? <Skeleton className="h-6 w-24 mt-1" /> : (
            <p className={cn("text-lg font-bold font-mono", (statementQ.data?.totals.dueToDate ?? 0) > 0 ? "text-destructive" : "text-foreground")}>
              {formatCOP(statementQ.data?.totals.dueToDate)}
            </p>
          )}
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Saldo total pendiente</p>
          {statementQ.isLoading ? <Skeleton className="h-6 w-24 mt-1" /> : (
            <p className="text-lg font-bold font-mono">{formatCOP(statementQ.data?.totals.balance ?? totalDebt)}</p>
          )}
        </div>
        <div className={cn("rounded-lg border p-3", credit > 0 && "border-success/40 bg-success/5")}>
          <p className="text-xs text-muted-foreground">Saldo a favor disponible</p>
          {statementQ.isLoading ? <Skeleton className="h-6 w-24 mt-1" /> : (
            <p className={cn("text-lg font-bold font-mono", credit > 0 && "text-success")}>{formatCOP(credit)}</p>
          )}
        </div>
      </div>
      {statementQ.isError && <ErrorState message={errorMessage(statementQ.error)} onRetry={() => statementQ.refetch()} />}

      {/* Monto recibido */}
      <div className="rounded-lg border bg-muted/30 p-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="space-y-2">
            <Label htmlFor="received" className="flex items-center gap-2"><Calculator className="w-4 h-4" /> Monto recibido (reparte automáticamente desde la cuota más antigua)</Label>
            <PesoInput id="received" value={received} onChange={distribute} className="h-11 text-lg" />
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => toggleAll(true)} disabled={!fees.length}>Pagar todo ({formatCOP(totalDebt)})</Button>
            <Button type="button" variant="ghost" onClick={() => { toggleAll(false); setReceived(null); setLeaveCredit(false); }}>Limpiar</Button>
          </div>
        </div>
        {received !== null && remainder > 0 && method !== "BALANCE" && (
          <label className="flex items-start gap-2 rounded-md border border-success/30 bg-success/5 p-3 text-sm cursor-pointer">
            <Checkbox checked={leaveCredit} onCheckedChange={v => setLeaveCredit(v === true)} className="mt-0.5" />
            <span>
              Dejar <b className="font-mono">{formatCOP(remainder)}</b> como <b>saldo a favor</b> del estudiante
              <span className="block text-xs text-muted-foreground">Se podrá usar después para pagar otras cuotas. Si no lo marca, ajuste el monto: no se puede recibir más de lo adeudado.</span>
            </span>
          </label>
        )}
      </div>

      {/* Cuotas pendientes */}
      <div className="rounded-lg border overflow-hidden">
        {feesQ.isLoading ? (
          <div className="p-4 space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
        ) : feesQ.isError ? (
          <div className="p-4"><ErrorState message={errorMessage(feesQ.error)} onRetry={() => feesQ.refetch()} /></div>
        ) : fees.length === 0 ? (
          <div className="p-6 text-center text-sm text-muted-foreground">
            <CheckCircle2 className="w-6 h-6 mx-auto mb-2 text-success" />
            El estudiante no tiene cuotas pendientes. Si entrega dinero, escriba el monto recibido y déjelo como saldo a favor.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Seleccionar todas"
                      checked={selected.length === fees.length}
                      onCheckedChange={v => toggleAll(v === true)}
                    />
                  </TableHead>
                  <TableHead>Concepto</TableHead>
                  <TableHead>Vence</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead className="text-right">Pagado</TableHead>
                  <TableHead className="text-right">Saldo</TableHead>
                  <TableHead className="text-right w-44">A pagar</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fees.map(f => {
                  const l = lineOf(f);
                  const bal = feeBalance(f);
                  const overdue = isOverdue(f);
                  return (
                    <TableRow key={f.id} className={cn(l.checked && "bg-primary/5")}>
                      <TableCell>
                        <Checkbox
                          aria-label={`Seleccionar ${feeLabel(f)}`}
                          checked={l.checked}
                          onCheckedChange={v => setLine(f, { checked: v === true, amount: l.amount || bal })}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="font-medium text-sm">{feeLabel(f)}</div>
                        <div className="flex gap-1 mt-0.5">
                          {overdue && <Badge variant="outline" className={FEE_STATUS.OVERDUE.className}>Vencida</Badge>}
                          {f.status === "PARTIAL" && <Badge variant="outline" className={FEE_STATUS.PARTIAL.className}>Abono parcial</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className={cn("whitespace-nowrap text-sm", overdue && "text-destructive")}>{formatDate(f.dueDate)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{formatCOP(f.netAmount ?? f.amount)}</TableCell>
                      <TableCell className="text-right font-mono text-sm text-muted-foreground">{formatCOP(f.totalPaid)}</TableCell>
                      <TableCell className="text-right font-mono text-sm font-semibold">{formatCOP(bal)}</TableCell>
                      <TableCell>
                        <PesoInput
                          value={l.checked ? l.amount : null}
                          placeholder={bal.toLocaleString("es-CO")}
                          max={bal}
                          onChange={v => setLine(f, { amount: v, checked: (v ?? 0) > 0 })}
                          className="h-9"
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {/* Medio de pago */}
      <div className="space-y-3">
        <Label>Medio de pago</Label>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
          {methodOptions.map(o => (
            <Button
              key={o.value}
              type="button"
              variant={method === o.value ? "default" : "outline"}
              className="h-auto py-3 whitespace-normal"
              onClick={() => {
                setMethod(o.value);
                if (o.value === "BALANCE") setLeaveCredit(false);
              }}
            >
              <o.icon className="w-4 h-4 mr-2 shrink-0" />
              <span className="text-sm leading-tight">{o.label}</span>
            </Button>
          ))}
        </div>

        {method === "CASH" && (
          <div className="grid gap-3 sm:grid-cols-2 rounded-lg border p-3">
            <div className="space-y-2">
              <Label htmlFor="cash-given">Efectivo recibido (para calcular el cambio)</Label>
              <PesoInput id="cash-given" value={cashGiven} onChange={setCashGiven} />
            </div>
            <div className="space-y-2">
              <Label>Cambio a devolver</Label>
              <div className={cn("h-10 flex items-center justify-end rounded-md border px-3 font-mono text-lg font-bold",
                change === null ? "text-muted-foreground" : change < 0 ? "text-destructive" : "text-success")}>
                {change === null ? "—" : change < 0 ? `Faltan ${formatCOP(-change)}` : formatCOP(change)}
              </div>
            </div>
          </div>
        )}

        {isNonCash(method) && (
          <div className="grid gap-3 sm:grid-cols-2 rounded-lg border p-3">
            <div className="space-y-2">
              <Label>Banco / billetera {needsBank(method) ? "" : "(opcional)"}</Label>
              <Select value={bank} onValueChange={setBank}>
                <SelectTrigger><SelectValue placeholder="Seleccione" /></SelectTrigger>
                <SelectContent>
                  {BANKS.map(b => <SelectItem key={b} value={b}>{b}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="reference">Referencia / nº de comprobante</Label>
              <div className="relative">
                <Input
                  id="reference"
                  value={reference}
                  onChange={e => setReference(e.target.value)}
                  placeholder={method === "CARD" ? "Nº de aprobación del datáfono" : "Nº de la transacción o consignación"}
                  className={cn("font-mono", duplicate && "border-destructive focus-visible:ring-destructive")}
                />
                {refCheck.isFetching && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-muted-foreground" />}
              </div>
            </div>
            {duplicate && (
              <Alert variant="destructive" className="sm:col-span-2">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Referencia ya registrada</AlertTitle>
                <AlertDescription>
                  Este comprobante ya se usó en el recibo <b>{duplicate.receipt?.receiptNumber || `#${duplicate.id}`}</b> por{" "}
                  <b>{formatCOP(duplicate.amount)}</b> el {formatDateTime(duplicate.paidAt)}. No reciba este pago: verifique con el acudiente
                  y reporte a un administrador si sospecha un comprobante falso.
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}

        {method === "BALANCE" && (
          <Alert>
            <Wallet className="h-4 w-4" />
            <AlertTitle>Pago con saldo a favor</AlertTitle>
            <AlertDescription>
              Se descontará del saldo a favor del estudiante ({formatCOP(credit)} disponibles). No entra dinero a la caja.
            </AlertDescription>
          </Alert>
        )}

        {method !== "BALANCE" && (
          <div className="space-y-2">
            <Label>
              Soporte del pago {needsAttachment(method) ? <span className="text-destructive">(obligatorio: foto del comprobante)</span> : "(opcional)"}
            </Label>
            <AttachmentPicker entityType="PAYMENT" value={attachments} onChange={setAttachments} label="Adjuntar foto / PDF del comprobante" />
            {dupAttachments.length > 0 && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Este soporte ya fue usado antes</AlertTitle>
                <AlertDescription>
                  {dupAttachments.map(a => <p key={a.id}>{a.fileName}: {a.duplicateWarning}</p>)}
                  <p className="mt-1">Un mismo comprobante no debería respaldar dos pagos. Verifique antes de continuar.</p>
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}
      </div>

      {/* Quién paga */}
      <div className="grid gap-3 sm:grid-cols-2">
        {method !== "BALANCE" && (
          <>
            <div className="space-y-2">
              <Label htmlFor="payer">Entregado por (nombre de quien paga)</Label>
              <Input id="payer" value={payerName} onChange={e => { setPayerTouched(true); setPayerName(e.target.value); }} placeholder="Nombre del acudiente o quien entrega" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="payer-doc">Documento de quien paga (opcional)</Label>
              <Input id="payer-doc" value={payerDocument} onChange={e => setPayerDocument(e.target.value)} />
            </div>
          </>
        )}
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="pay-notes">Observaciones (opcional)</Label>
          <Textarea id="pay-notes" rows={2} value={notes} onChange={e => setNotes(e.target.value)} />
        </div>
      </div>

      {/* Total y acción */}
      <div className="rounded-lg border-2 border-primary/30 bg-primary/5 p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Total a cobrar · {methodLabel(method)}</p>
          <p className="text-3xl font-bold font-mono">{formatCOP(total)}</p>
          {creditAmount > 0 && <p className="text-xs text-success">Incluye {formatCOP(creditAmount)} como saldo a favor</p>}
        </div>
        <div className="space-y-2 md:max-w-md">
          {errors.length > 0 && total + (received ?? 0) > 0 && (
            <ul className="text-xs text-destructive space-y-0.5">
              {errors.map(e => <li key={e}>• {e}</li>)}
            </ul>
          )}
          <Button size="lg" className="w-full" disabled={errors.length > 0 || register.isPending} onClick={() => setConfirmOpen(true)}>
            <ShieldCheck className="w-4 h-4 mr-2" /> Revisar y cobrar
          </Button>
        </div>
      </div>

      <ConfirmChargeDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        studentName={studentFullName(student)}
        lines={[
          ...selected.map(l => ({ label: `${feeLabel(l.fee)} · vence ${formatDate(l.fee.dueDate)}`, amount: l.amount, partial: l.amount < feeBalance(l.fee) })),
          ...(creditAmount > 0 ? [{ label: "Saldo a favor", amount: creditAmount, partial: false }] : []),
        ]}
        total={total}
        method={method}
        bank={bank}
        reference={refTrim}
        payerName={payerName.trim()}
        attachments={attachments}
        change={change}
        loading={register.isPending}
        onConfirm={submit}
      />
    </div>
  );
}

function ConfirmChargeDialog({
  open, onOpenChange, studentName, lines, total, method, bank, reference, payerName, attachments, change, loading, onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  studentName: string;
  lines: Array<{ label: string; amount: number; partial: boolean }>;
  total: number;
  method: Method;
  bank: string;
  reference: string;
  payerName: string;
  attachments: Attachment[];
  change: number | null;
  loading: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={o => !loading && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[520px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Confirmar cobro</DialogTitle>
          <DialogDescription>Revise con el acudiente antes de registrar. El pago no se puede borrar después.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <span className="text-muted-foreground">Estudiante</span><span className="font-semibold">{studentName}</span>
            <span className="text-muted-foreground">Medio</span><span>{methodLabel(method)}{bank ? ` · ${bank}` : ""}</span>
            {reference && (<><span className="text-muted-foreground">Referencia</span><span className="font-mono">{reference}</span></>)}
            {payerName && method !== "BALANCE" && (<><span className="text-muted-foreground">Entregado por</span><span>{payerName}</span></>)}
            {attachments.length > 0 && (<><span className="text-muted-foreground">Soportes</span><span>{attachments.length} archivo{attachments.length === 1 ? "" : "s"}</span></>)}
          </div>
          <div className="rounded-lg border divide-y">
            {lines.map((l, i) => (
              <div key={i} className="flex justify-between gap-4 px-3 py-2">
                <span>{l.label}{l.partial && <span className="ml-1 text-xs text-warning">(abono)</span>}</span>
                <span className="font-mono">{formatCOP(l.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between px-3 py-2 font-bold bg-muted/40 text-base">
              <span>Total</span><span className="font-mono">{formatCOP(total)}</span>
            </div>
          </div>
          {change !== null && change > 0 && (
            <p className="rounded-md bg-success/10 text-success px-3 py-2 font-medium">Cambio a devolver: <span className="font-mono">{formatCOP(change)}</span></p>
          )}
          {attachments.some(a => a.duplicateWarning) && (
            <p className="rounded-md bg-destructive/10 text-destructive px-3 py-2 text-xs">
              <AlertTriangle className="inline w-3.5 h-3.5 mr-1" /> Uno de los soportes ya fue usado en otro pago.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>Volver</Button>
          <Button onClick={onConfirm} disabled={loading}>
            {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}
            Registrar pago y generar recibo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================ Cobros de la caja

function SessionPayments({ payments }: { payments: Payment[] }) {
  const { toast } = useToast();
  const voidMut = useRequestVoidPayment();
  const [receiptFor, setReceiptFor] = useState<number | null>(null);
  const [voidTarget, setVoidTarget] = useState<Payment | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Cobros de esta caja</CardTitle>
        <CardDescription>Los pagos no se pueden borrar. Si hubo un error, solicite la anulación: la aprueba otro administrador.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {payments.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">Aún no hay cobros en esta caja.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead>Hora</TableHead>
                  <TableHead>Recibo</TableHead>
                  <TableHead>Estudiante</TableHead>
                  <TableHead>Medio</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map(p => (
                  <TableRow key={p.id} className={cn(p.status === "VOIDED" && "opacity-60")}>
                    <TableCell className="whitespace-nowrap text-sm">{formatTime(p.paidAt)}</TableCell>
                    <TableCell className="font-mono text-sm">{p.receipt?.receiptNumber || "—"}</TableCell>
                    <TableCell className="text-sm">{studentFullName(p.student)}</TableCell>
                    <TableCell className="text-sm">
                      {methodLabel(p.method)}
                      {p.reference && <div className="text-xs text-muted-foreground font-mono">{p.bank ? `${p.bank} · ` : ""}{p.reference}</div>}
                    </TableCell>
                    <TableCell className={cn("text-right font-mono", p.status === "VOIDED" && "line-through")}>{formatCOP(p.amount)}</TableCell>
                    <TableCell><PaymentStatusBadge p={p} /></TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" onClick={() => setReceiptFor(p.id)} title="Ver / reimprimir recibo">
                        <Printer className="w-4 h-4" />
                      </Button>
                      {p.status === "ACTIVE" && (
                        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setVoidTarget(p)} title="Solicitar anulación">
                          <Ban className="w-4 h-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      <ReceiptDialog paymentId={receiptFor} open={!!receiptFor} onOpenChange={o => !o && setReceiptFor(null)} />
      <ReasonDialog
        open={!!voidTarget}
        onOpenChange={o => !o && setVoidTarget(null)}
        title="Solicitar anulación del pago"
        description={voidTarget ? `Recibo ${voidTarget.receipt?.receiptNumber || `#${voidTarget.id}`} · ${studentFullName(voidTarget.student)} · ${formatCOP(voidTarget.amount)}` : undefined}
        hint="La anulación no es inmediata: el pago sigue vigente hasta que otro administrador apruebe la solicitud. El motivo queda en la bitácora de auditoría."
        confirmLabel="Enviar solicitud"
        destructive
        loading={voidMut.isPending}
        onConfirm={reason => {
          if (!voidTarget) return;
          voidMut.mutate(
            { paymentId: voidTarget.id, reason },
            {
              onSuccess: r => {
                toast({ title: "Solicitud enviada", description: `${r.message}. Un administrador debe aprobarla.` });
                setVoidTarget(null);
              },
              onError: e => toast({ variant: "destructive", title: "No se pudo solicitar la anulación", description: errorMessage(e) }),
            },
          );
        }}
      />
    </Card>
  );
}

// ============================================================================ Cierre (arqueo ciego)

function CloseCashDialog({ open, onOpenChange, onClosed }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onClosed: (r: { session: CashSession; totals: CashTotals }, declared: number, notes: string, denominations: Denominations | null) => void;
}) {
  const { toast } = useToast();
  const close = useCloseCash();
  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const [direct, setDirect] = useState(false);
  const [directTotal, setDirectTotal] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const countTotal = sum(DENOMS.map(d => d.value * (counts[d.key] ?? 0)));
  const hasEntry = direct ? directTotal !== null : Object.values(counts).some(v => v !== null && v !== undefined);
  const declared = direct ? directTotal ?? 0 : countTotal;
  const denominations: Denominations | null = !direct && hasEntry
    ? Object.fromEntries(DENOMS.filter(d => (counts[d.key] ?? 0) > 0).map(d => [d.key, counts[d.key] ?? 0]))
    : null;

  const setOpen = (o: boolean) => {
    if (close.isPending) return;
    if (!o) setConfirming(false);
    onOpenChange(o);
  };

  const submit = () =>
    close.mutate(
      { declaredCash: declared, notes: notes.trim() || undefined, denominations: denominations ?? undefined },
      {
        onSuccess: res => {
          setConfirming(false);
          onClosed(res, declared, notes.trim(), denominations);
        },
        onError: e => {
          setServerError(errorMessage(e));
          setConfirming(false);
          toast({ variant: "destructive", title: "No se pudo cerrar la caja", description: errorMessage(e) });
        },
      },
    );

  const group = (kind: "billete" | "moneda") => (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold uppercase text-muted-foreground">{kind === "billete" ? "Billetes" : "Monedas"}</p>
      {DENOMS.filter(d => d.kind === kind).map(d => {
        const q = counts[d.key] ?? null;
        return (
          <div key={d.key} className="grid grid-cols-[5.5rem_1fr_7rem] items-center gap-2">
            <span className="font-mono text-sm">${d.label}</span>
            <Input
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              aria-label={`Cantidad de ${kind}s de ${d.label}`}
              value={q === null ? "" : q}
              disabled={direct}
              onChange={e => {
                const raw = e.target.value.replace(/\D/g, "");
                setCounts(prev => ({ ...prev, [d.key]: raw === "" ? null : parseInt(raw, 10) }));
                setServerError(null);
              }}
              className="h-8 text-right font-mono"
              placeholder="0"
            />
            <span className="text-right font-mono text-sm text-muted-foreground">{q ? formatCOP(q * d.value) : "—"}</span>
          </div>
        );
      })}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-[640px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Calculator className="w-5 h-5" /> Arqueo y cierre de caja</DialogTitle>
          <DialogDescription>
            Cuente todo el efectivo del cajón (incluida la base). Por seguridad, el sistema no muestra el valor esperado hasta que usted declare el conteo.
          </DialogDescription>
        </DialogHeader>

        {!confirming ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-sm">
              <Checkbox id="direct" checked={direct} onCheckedChange={v => { setDirect(v === true); setServerError(null); }} />
              <Label htmlFor="direct" className="font-normal cursor-pointer">Escribir el total directamente (sin conteo por denominación)</Label>
            </div>
            {direct ? (
              <div className="space-y-2">
                <Label htmlFor="direct-total">Total de efectivo contado</Label>
                <PesoInput id="direct-total" value={directTotal} onChange={v => { setDirectTotal(v); setServerError(null); }} className="h-11 text-lg" autoFocus />
              </div>
            ) : (
              <div className="grid gap-6 sm:grid-cols-2">
                {group("billete")}
                {group("moneda")}
              </div>
            )}
            <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3">
              <span className="text-sm font-medium">Efectivo declarado</span>
              <span className="text-2xl font-bold font-mono">{formatCOP(declared)}</span>
            </div>
            <div className="space-y-2">
              <Label htmlFor="close-notes">Observaciones del cierre</Label>
              <Textarea
                id="close-notes"
                rows={3}
                value={notes}
                onChange={e => { setNotes(e.target.value); setServerError(null); }}
                placeholder="Si el conteo no cuadra con el sistema, explique la diferencia (mínimo 10 caracteres)"
                className={cn(serverError && "border-destructive")}
              />
              <p className="text-xs text-muted-foreground">Obligatorias si hay diferencia entre lo contado y lo esperado.</p>
            </div>
            {serverError && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>{serverError}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
              <Button disabled={!hasEntry} onClick={() => setConfirming(true)}>Continuar</Button>
            </DialogFooter>
            {!hasEntry && <p className="text-xs text-muted-foreground text-right">Registre el conteo (si no hay efectivo, escriba 0).</p>}
          </div>
        ) : (
          <div className="space-y-4">
            <Alert>
              <Lock className="h-4 w-4" />
              <AlertTitle>¿Cerrar la caja declarando {formatCOP(declared)} en efectivo?</AlertTitle>
              <AlertDescription>
                Después de cerrar no podrá registrar más cobros en esta caja ni cambiar el conteo. El cierre quedará pendiente de revisión.
              </AlertDescription>
            </Alert>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)} disabled={close.isPending}>Volver al conteo</Button>
              <Button variant="destructive" onClick={submit} disabled={close.isPending}>
                {close.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Lock className="w-4 h-4 mr-2" />}
                Cerrar caja definitivamente
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CloseResultDialog({ outcome, onOpenChange }: { outcome: CloseOutcome | null; onOpenChange: (o: boolean) => void }) {
  const d = outcome?.data;
  return (
    <Dialog open={!!outcome} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="w-5 h-5 text-success" /> Caja #{d?.sessionId} cerrada</DialogTitle>
          <DialogDescription>Imprima el arqueo, fírmelo y entréguelo junto con el efectivo. Un administrador o contador revisará el cierre.</DialogDescription>
        </DialogHeader>
        {d && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">Esperado</p>
                <p className="font-mono font-bold">{formatCOP(d.expected)}</p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">Declarado</p>
                <p className="font-mono font-bold">{formatCOP(d.declared)}</p>
              </div>
              <div className={cn("rounded-lg border p-3", d.difference ? "border-destructive/40 bg-destructive/5" : "border-success/40 bg-success/5")}>
                <p className="text-xs text-muted-foreground">Diferencia</p>
                <p className={cn("font-mono font-bold", d.difference ? "text-destructive" : "text-success")}>{formatCOP(d.difference)}</p>
              </div>
            </div>
            {d.difference ? (
              <p className="text-sm text-destructive">
                {d.difference > 0 ? "Sobrante" : "Faltante"} de {formatCOP(Math.abs(d.difference))}. Quedó registrado con su explicación para revisión.
              </p>
            ) : (
              <p className="text-sm text-success">La caja cuadra.</p>
            )}
            <div className="rounded-lg border divide-y text-sm">
              {Object.entries(d.byMethod).filter(([, v]) => v).map(([m, v]) => (
                <div key={m} className="flex justify-between px-3 py-1.5"><span>{methodLabel(m)}</span><span className="font-mono">{formatCOP(v)}</span></div>
              ))}
              <div className="flex justify-between px-3 py-1.5 font-semibold bg-muted/40">
                <span>Total recaudado ({d.payments.filter(p => p.status === "ACTIVE").length} cobros)</span>
                <span className="font-mono">{formatCOP(sum(Object.values(d.byMethod)))}</span>
              </div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cerrar</Button>
          <Button onClick={() => d && printArqueo(d)}><Printer className="w-4 h-4 mr-2" /> Imprimir arqueo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================ Detalle / revisión de una caja

function SessionDetailDialog({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const q = useCashSession(id);
  const review = useReviewCash();
  const [reviewNotes, setReviewNotes] = useState("");
  useEffect(() => setReviewNotes(""), [id]);

  const d = q.data;
  const s = d?.session;
  const stored = s ? parseTotalsByMethod(s.totalsByMethod) : null;
  const byMethod = stored ?? d?.liveTotals.byMethod ?? {};
  const expenses = (d?.expenses ?? []) as ExpenseRow[];
  const voidedAfter = new Set((d?.voidedAfterClose ?? []).map(p => p.id));
  const denominations = (s as (CashSession & { denominations?: Denominations | null }) | undefined)?.denominations ?? null;
  const isOwn = !!s && s.userId === user?.id;
  const canReview = can(user?.role, "CASH_REVIEW") && s?.status === "CLOSED" && !isOwn;
  const reviewNotesRequired = !!s?.difference;
  const reviewValid = !reviewNotesRequired || reviewNotes.trim().length >= 5;
  const liveChanged = !!stored && !!d && sum(Object.values(stored)) !== d.liveTotals.totalCollected;

  const toArqueo = (): ArqueoData | null =>
    s && d
      ? {
          sessionId: s.id,
          cashier: s.user?.name || "—",
          orgName: s.organization?.name,
          status: s.status,
          openedAt: s.openedAt,
          closedAt: s.closedAt,
          openingAmount: s.openingAmount,
          openingNotes: s.openingNotes,
          byMethod,
          cashExpenses: d.liveTotals.cashExpenses,
          payments: d.payments,
          expected: s.expectedCash ?? (s.status === "OPEN" ? d.liveTotals.expectedCash : null),
          declared: s.declaredCash ?? null,
          difference: s.difference ?? null,
          notes: s.closingNotes,
          denominations,
          reviewedBy: s.reviewedBy?.name,
          reviewedAt: s.reviewedAt,
          reviewNotes: s.reviewNotes,
        }
      : null;

  const doReview = () => {
    if (!s) return;
    review.mutate(
      { id: s.id, notes: reviewNotes.trim() || undefined },
      {
        onSuccess: () => {
          toast({ title: "Caja revisada", description: `La caja #${s.id} quedó marcada como revisada.` });
          onOpenChange(false);
        },
        onError: e => toast({ variant: "destructive", title: "No se pudo marcar como revisada", description: errorMessage(e) }),
      },
    );
  };

  return (
    <Dialog open={!!id} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[900px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Caja #{id}
            {s && <Badge variant="outline" className={CASH_STATUS[s.status]?.className}>{CASH_STATUS[s.status]?.label}</Badge>}
          </DialogTitle>
          <DialogDescription>{s ? `${s.user?.name || "—"} · ${s.organization?.name || "Todas las instituciones"}` : "Cargando…"}</DialogDescription>
        </DialogHeader>

        {q.isLoading ? (
          <div className="space-y-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-40 w-full" /></div>
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : s && d ? (
          <div className="space-y-5 text-sm">
            {d.voidedAfterClose.length > 0 && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>{d.voidedAfterClose.length} pago{d.voidedAfterClose.length === 1 ? "" : "s"} anulado{d.voidedAfterClose.length === 1 ? "" : "s"} DESPUÉS del cierre</AlertTitle>
                <AlertDescription>
                  El cierre registró estos pagos como cobrados, pero luego se anularon. Verifique que el dinero se haya devuelto realmente: es una señal típica de desvío.
                  <ul className="mt-1 list-disc pl-5">
                    {d.voidedAfterClose.map(p => (
                      <li key={p.id}>
                        {p.receipt?.receiptNumber || `#${p.id}`} · {studentFullName(p.student)} · {formatCOP(p.amount)} · anulado {formatDateTime(p.voidedAt)}
                        {p.voidReason ? ` — ${p.voidReason}` : ""}
                      </li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Apertura</p><p>{formatDateTime(s.openedAt)}</p></div>
              <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Cierre</p><p>{formatDateTime(s.closedAt)}</p></div>
              <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Base</p><p className="font-mono">{formatCOP(s.openingAmount)}</p></div>
              <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Egresos en efectivo</p><p className="font-mono">{formatCOP(d.liveTotals.cashExpenses)}</p></div>
              <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Efectivo esperado</p><p className="font-mono font-semibold">{s.expectedCash === null || s.expectedCash === undefined ? formatCOP(d.liveTotals.expectedCash) : formatCOP(s.expectedCash)}</p></div>
              <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Efectivo declarado</p><p className="font-mono font-semibold">{s.declaredCash === null || s.declaredCash === undefined ? "—" : formatCOP(s.declaredCash)}</p></div>
              <div className={cn("rounded-lg border p-3 col-span-2", s.difference ? "border-destructive/40 bg-destructive/5" : "")}>
                <p className="text-xs text-muted-foreground">Diferencia</p>
                <DifferenceValue value={s.difference} className="text-base" />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <p className="font-semibold mb-1">Recaudo por medio {stored ? "(al cierre)" : "(en vivo)"}</p>
                <div className="rounded-lg border divide-y">
                  {Object.entries(byMethod).filter(([, v]) => v).map(([m, v]) => (
                    <div key={m} className="flex justify-between px-3 py-1.5"><span>{methodLabel(m)}</span><span className="font-mono">{formatCOP(v)}</span></div>
                  ))}
                  <div className="flex justify-between px-3 py-1.5 font-semibold bg-muted/40"><span>Total</span><span className="font-mono">{formatCOP(sum(Object.values(byMethod)))}</span></div>
                </div>
                {liveChanged && (
                  <p className="mt-1 text-xs text-destructive">
                    Hoy el recaudo vigente de esta caja es {formatCOP(d.liveTotals.totalCollected)} (cambió después del cierre).
                  </p>
                )}
              </div>
              <div className="space-y-2">
                {denominations && Object.keys(denominations).length > 0 && (
                  <div>
                    <p className="font-semibold mb-1">Conteo declarado</p>
                    <div className="rounded-lg border divide-y">
                      {DENOMS.filter(x => (denominations[x.key] ?? 0) > 0).map(x => (
                        <div key={x.key} className="flex justify-between px-3 py-1">
                          <span>{x.kind === "billete" ? "Billete" : "Moneda"} ${x.label} × {denominations[x.key]}</span>
                          <span className="font-mono">{formatCOP(x.value * (denominations[x.key] ?? 0))}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {s.openingNotes && <p><span className="text-muted-foreground">Notas de apertura:</span> {s.openingNotes}</p>}
                {s.closingNotes && <p><span className="text-muted-foreground">Observaciones del cierre:</span> {s.closingNotes}</p>}
                {s.status === "REVIEWED" && (
                  <p className="rounded-md bg-muted/50 p-2">
                    <ClipboardCheck className="inline w-4 h-4 mr-1" />
                    Revisada por <b>{s.reviewedBy?.name || "—"}</b> el {formatDateTime(s.reviewedAt)}{s.reviewNotes ? ` — ${s.reviewNotes}` : ""}
                  </p>
                )}
              </div>
            </div>

            <div>
              <p className="font-semibold mb-1">Cobros ({d.payments.length})</p>
              {d.payments.length === 0 ? (
                <p className="text-muted-foreground">Sin cobros.</p>
              ) : (
                <div className="rounded-lg border overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/50">
                        <TableHead>Hora</TableHead><TableHead>Recibo</TableHead><TableHead>Estudiante</TableHead>
                        <TableHead>Medio</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Estado</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {d.payments.map(p => (
                        <TableRow key={p.id} className={cn(voidedAfter.has(p.id) && "bg-destructive/10")}>
                          <TableCell className="whitespace-nowrap">{formatTime(p.paidAt)}</TableCell>
                          <TableCell className="font-mono">{p.receipt?.receiptNumber || "—"}</TableCell>
                          <TableCell>{studentFullName(p.student)}</TableCell>
                          <TableCell>{methodLabel(p.method)}{p.reference && <div className="text-xs text-muted-foreground font-mono">{p.reference}</div>}</TableCell>
                          <TableCell className={cn("text-right font-mono", p.status === "VOIDED" && "line-through")}>{formatCOP(p.amount)}</TableCell>
                          <TableCell>
                            <PaymentStatusBadge p={p} />
                            {voidedAfter.has(p.id) && <div className="text-xs text-destructive font-medium mt-0.5">Anulado tras el cierre</div>}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>

            {expenses.length > 0 && (
              <div>
                <p className="font-semibold mb-1">Egresos ({expenses.length})</p>
                <div className="rounded-lg border divide-y">
                  {expenses.map(e => (
                    <div key={e.id} className="flex justify-between gap-3 px-3 py-1.5">
                      <span>{formatDateTime(e.date)} · {e.description || e.category || "Egreso"} · {methodLabel(e.paymentMethod || "CASH")}{e.status && e.status !== "completed" ? ` (${e.status})` : ""}</span>
                      <span className="font-mono">{formatCOP(e.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {s.status === "CLOSED" && can(user?.role, "CASH_REVIEW") && (
              isOwn ? (
                <p className="text-xs text-muted-foreground">Esta es su propia caja: debe revisarla otra persona.</p>
              ) : canReview && (
                <div className="rounded-lg border border-primary/30 p-3 space-y-2">
                  <Label htmlFor="review-notes">Observaciones de la revisión {reviewNotesRequired ? <span className="text-destructive">(obligatorias: la caja tiene diferencia)</span> : "(opcional)"}</Label>
                  <Textarea id="review-notes" rows={2} value={reviewNotes} onChange={e => setReviewNotes(e.target.value)} placeholder="Ej.: efectivo recibido y verificado; faltante descontado al cajero" />
                </div>
              )
            )}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cerrar</Button>
          {s && d && (
            <Button variant="outline" onClick={() => { const a = toArqueo(); if (a) printArqueo(a); }}>
              <Printer className="w-4 h-4 mr-2" /> Imprimir arqueo
            </Button>
          )}
          {canReview && (
            <Button onClick={doReview} disabled={!reviewValid || review.isPending}>
              {review.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ClipboardCheck className="w-4 h-4 mr-2" />}
              Marcar como revisada
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviewSessions() {
  const [status, setStatus] = useState("CLOSED");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<number | null>(null);
  const q = useCashSessions({ status: status === "ALL" ? undefined : status, page });
  const sessions = q.data?.sessions ?? [];
  const totalPages = q.data?.totalPages ?? 1;

  return (
    <Card>
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-lg">Cierres por revisar</CardTitle>
          <CardDescription>Compare lo esperado con lo declarado, verifique el efectivo recibido y marque la caja como revisada.</CardDescription>
        </div>
        <Select value={status} onValueChange={v => { setStatus(v); setPage(1); }}>
          <SelectTrigger className="w-full sm:w-[200px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="CLOSED">Por revisar</SelectItem>
            <SelectItem value="REVIEWED">Revisadas</SelectItem>
            <SelectItem value="OPEN">Abiertas ahora</SelectItem>
            <SelectItem value="ALL">Todas</SelectItem>
          </SelectContent>
        </Select>
      </CardHeader>
      <CardContent className="space-y-3">
        {q.isLoading ? (
          <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : sessions.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">
            {status === "CLOSED" ? "No hay cierres pendientes de revisión." : "No hay cajas para mostrar."}
          </p>
        ) : (
          <>
            <SessionsTable sessions={sessions} showCashier onOpen={setOpenId} />
            {totalPages > 1 && (
              <div className="flex items-center justify-end gap-2 text-sm">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft className="w-4 h-4" /></Button>
                <span>Página {page} de {totalPages}</span>
                <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}><ChevronRight className="w-4 h-4" /></Button>
              </div>
            )}
          </>
        )}
      </CardContent>
      <SessionDetailDialog id={openId} onOpenChange={o => !o && setOpenId(null)} />
    </Card>
  );
}

// ============================================================================ Mi caja

const EMPTY_TOTALS: CashTotals = { byMethod: {}, paymentsCount: 0, voidedCount: 0, totalCollected: 0, cashIn: 0, cashExpenses: 0, expectedCash: 0 };

function MyCash() {
  const { user } = useAuth();
  const q = useCurrentCash();
  const [closeOpen, setCloseOpen] = useState(false);
  const [outcome, setOutcome] = useState<CloseOutcome | null>(null);
  const [searchParams] = useSearchParams();
  const hasLinkedStudent = !!searchParams.get("studentId");

  const session = q.data?.session ?? null;
  const totals = q.data?.totals ?? EMPTY_TOTALS;
  const payments = q.data?.payments ?? [];

  const handleClosed = (r: { session: CashSession; totals: CashTotals }, declared: number, notes: string, denominations: Denominations | null) => {
    setCloseOpen(false);
    setOutcome({
      data: {
        sessionId: r.session.id,
        cashier: user?.name || "—",
        orgName: session?.organization?.name,
        status: r.session.status,
        openedAt: r.session.openedAt,
        closedAt: r.session.closedAt,
        openingAmount: r.session.openingAmount,
        openingNotes: r.session.openingNotes,
        byMethod: r.totals.byMethod,
        cashExpenses: r.totals.cashExpenses,
        payments,
        expected: r.session.expectedCash ?? r.totals.expectedCash,
        declared: r.session.declaredCash ?? declared,
        difference: r.session.difference ?? declared - r.totals.expectedCash,
        notes: r.session.closingNotes ?? (notes || null),
        denominations,
      },
    });
  };

  if (q.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;

  return (
    <div className="space-y-6">
      {session ? (
        <>
          <SessionHeader session={session} totals={totals} onClose={() => setCloseOpen(true)} />
          <ChargePanel session={session} />
          <SessionPayments payments={payments} />
          <CloseCashDialog open={closeOpen} onOpenChange={setCloseOpen} onClosed={handleClosed} />
        </>
      ) : (
        <>
          {hasLinkedStudent && (
            <Alert className="border-primary/40">
              <Wallet className="h-4 w-4" />
              <AlertTitle>Hay un cobro pendiente</AlertTitle>
              <AlertDescription>Abra la caja para cobrarle al estudiante seleccionado; aparecerá listo en el panel de cobro.</AlertDescription>
            </Alert>
          )}
          <OpenCashCard />
          {user && <RecentSessions userId={user.id} />}
        </>
      )}
      <CloseResultDialog outcome={outcome} onOpenChange={o => !o && setOutcome(null)} />
    </div>
  );
}

// ============================================================================ Página

function PendingReviewBadge() {
  const q = useCashSessions({ status: "CLOSED" });
  const n = q.data?.total ?? 0;
  return n > 0 ? <Badge className="h-5 px-1.5 bg-warning text-warning-foreground">{n}</Badge> : null;
}

export default function Caja() {
  const { user } = useAuth();
  const canCollect = can(user?.role, "FIN_COLLECT");
  const canReview = can(user?.role, "CASH_REVIEW");

  return (
    <MainLayout>
      <div className="space-y-6 animate-fade-in">
        <div>
          <h1 className="text-2xl md:text-3xl font-heading font-bold text-foreground">Caja</h1>
          <p className="text-muted-foreground mt-1">Cobros en ventanilla con recibo numerado, arqueo y revisión de cierres</p>
        </div>

        {!canCollect ? (
          <Alert>
            <Lock className="h-4 w-4" />
            <AlertTitle>Sin acceso a caja</AlertTitle>
            <AlertDescription>Su rol no permite registrar cobros. Si necesita acceso, solicítelo a un administrador.</AlertDescription>
          </Alert>
        ) : canReview ? (
          <Tabs defaultValue="mine" className="space-y-4">
            <TabsList className="bg-muted/50">
              <TabsTrigger value="mine">Mi caja</TabsTrigger>
              <TabsTrigger value="review" className="gap-2">
                Cierres por revisar
                <PendingReviewBadge />
              </TabsTrigger>
            </TabsList>
            <TabsContent value="mine"><MyCash /></TabsContent>
            <TabsContent value="review"><ReviewSessions /></TabsContent>
          </Tabs>
        ) : (
          <MyCash />
        )}
      </div>
    </MainLayout>
  );
}
