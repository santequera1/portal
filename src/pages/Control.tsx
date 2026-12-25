/**
 * Control y auditoría: recaudo por cajero, pagos, anulaciones, consecutivo de recibos y bitácora.
 */
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MainLayout } from "@/components/layout/MainLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertTriangle, Ban, CheckCircle2, ChevronDown, ChevronRight, Download, FileSearch, Hash, Landmark, Loader2,
  RefreshCw, Search, ShieldAlert, ShieldCheck, ShieldX, Vault,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganization } from "@/contexts/OrganizationContext";
import { useToast } from "@/hooks/use-toast";
import {
  useAuditLog, useCollections, usePaymentsList, useReceiptSequence, useVoidedPayments, verifyAuditChain,
} from "@/hooks/useFinanceOps";
import { ReceiptDialog } from "@/components/finance/ReceiptDialog";
import {
  METHOD_LABEL, ROLE_LABEL, can, downloadCsv, formatCOP, formatDate, formatDateTime, methodLabel, studentFullName,
} from "@/lib/finance";
import type { AuditLogEntry, Payment } from "@/types";

// ------------------------------------------------------------------ Utilidades

const ALL = "all";

const isoDate = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const daysAgo = (n: number) => isoDate(new Date(Date.now() - n * 86_400_000));

const SOURCE_LABEL: Record<string, string> = {
  CASHIER: "Caja",
  HISTORICAL: "Histórico aprobado",
  IMPORT: "Importado",
  BALANCE: "Saldo a favor",
};
const sourceLabel = (s?: string | null) => (s ? SOURCE_LABEL[s] || s : "—");

const ACTION_LABEL: Record<string, { label: string; className: string }> = {
  CREATE: { label: "Crear", className: "bg-success/10 text-success border-success/20" },
  UPDATE: { label: "Modificar", className: "bg-primary/10 text-primary border-primary/20" },
  DELETE: { label: "Eliminar", className: "bg-destructive/10 text-destructive border-destructive/20" },
  VOID: { label: "Anular", className: "bg-destructive/10 text-destructive border-destructive/20" },
  REQUEST: { label: "Solicitud", className: "bg-warning/10 text-warning border-warning/20" },
  APPROVE: { label: "Aprobar", className: "bg-success/10 text-success border-success/20" },
  REJECT: { label: "Rechazar", className: "bg-destructive/10 text-destructive border-destructive/20" },
  CANCEL: { label: "Cancelar", className: "bg-muted text-muted-foreground border-border" },
  OPEN: { label: "Abrir caja", className: "bg-primary/10 text-primary border-primary/20" },
  CLOSE: { label: "Cerrar caja", className: "bg-primary/10 text-primary border-primary/20" },
  REVIEW: { label: "Revisar", className: "bg-primary/10 text-primary border-primary/20" },
  PRINT: { label: "Imprimir", className: "bg-muted text-muted-foreground border-border" },
  ISSUE: { label: "Expedir", className: "bg-primary/10 text-primary border-primary/20" },
  LOGIN: { label: "Ingreso", className: "bg-muted text-muted-foreground border-border" },
  LOGIN_FAILED: { label: "Ingreso fallido", className: "bg-warning/10 text-warning border-warning/20" },
  NOTE: { label: "Nota", className: "bg-muted text-muted-foreground border-border" },
  VALIDATE: { label: "Validar", className: "bg-success/10 text-success border-success/20" },
  SURCHARGE: { label: "Recargos", className: "bg-warning/10 text-warning border-warning/20" },
  UPLOAD: { label: "Adjuntar", className: "bg-muted text-muted-foreground border-border" },
};

const ENTITY_LABEL: Record<string, string> = {
  PAYMENT: "Pago",
  RECEIPT: "Recibo",
  FEE: "Cuota",
  FEE_TYPE: "Tipo de cuota",
  TRANSACTION: "Transacción",
  CASH_SESSION: "Caja",
  APPROVAL: "Aprobación",
  CLAIM: "Reclamo",
  ATTACHMENT: "Adjunto",
  CERTIFICATE: "Certificado",
  STUDENT: "Estudiante",
  USER: "Usuario",
};

function useDebounced<T>(value: T, ms = 400) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function useErrorToast(error: unknown, title: string) {
  const { toast } = useToast();
  const message = error instanceof Error ? error.message : null;
  useEffect(() => {
    if (message) toast({ title, description: message, variant: "destructive" });
  }, [message, title, toast]);
}

const shortCOP = (v: number) =>
  v >= 1_000_000 ? `$${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M` : v >= 1000 ? `$${Math.round(v / 1000)}k` : `$${v}`;

// ------------------------------------------------------------------ Componentes genéricos

interface Range { from: string; to: string }

function DateRangeFields({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <>
      <div className="space-y-1.5">
        <Label>Desde</Label>
        <Input type="date" value={value.from} max={value.to || undefined} onChange={e => onChange({ ...value, from: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label>Hasta</Label>
        <Input type="date" value={value.to} min={value.from || undefined} onChange={e => onChange({ ...value, to: e.target.value })} />
      </div>
    </>
  );
}

function OrgSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { organizations } = useOrganization();
  return (
    <div className="space-y-1.5">
      <Label>Institución</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Todas las instituciones</SelectItem>
          {organizations.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

function FilterBar({ children }: { children: ReactNode }) {
  return <div className="bg-card rounded-xl border border-border p-4 shadow-card grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">{children}</div>;
}

function Stat({ label, value, sub, icon }: { label: string; value: string; sub?: string; icon?: ReactNode }) {
  return (
    <div className="stat-card !p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="text-xl font-bold font-mono text-foreground mt-1">{value}</p>
          {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
        </div>
        {icon && <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center">{icon}</div>}
      </div>
    </div>
  );
}

function LoadingRows({ n = 6 }: { n?: number }) {
  return <div className="space-y-2">{Array.from({ length: n }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>;
}

function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="py-10 text-center space-y-3">
      <AlertTriangle className="w-8 h-8 mx-auto text-destructive" />
      <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : "Error al cargar"}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>Reintentar</Button>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-10 text-center text-sm text-muted-foreground">{text}</p>;
}

function Pager({ page, totalPages, total, onPage }: { page: number; totalPages: number; total: number; onPage: (p: number) => void }) {
  if (totalPages <= 1) return <p className="pt-3 text-xs text-muted-foreground">{total} registros</p>;
  return (
    <div className="flex items-center justify-between pt-3 text-sm">
      <span className="text-muted-foreground">{total} registros · página {page} de {totalPages}</span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</Button>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Siguiente</Button>
      </div>
    </div>
  );
}

function PaymentStatusBadge({ status }: { status: string }) {
  return status === "VOIDED"
    ? <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20">Anulado</Badge>
    : <Badge variant="outline" className="bg-success/10 text-success border-success/20">Activo</Badge>;
}

// ------------------------------------------------------------------ 1. Recaudo

function RecaudoTab({ range, setRange, orgId, setOrgId }: { range: Range; setRange: (r: Range) => void; orgId: string; setOrgId: (v: string) => void }) {
  const q = useCollections({ from: range.from || undefined, to: range.to || undefined, organizationId: orgId !== ALL ? Number(orgId) : undefined });
  useErrorToast(q.error, "Error al cargar el recaudo");
  const data = q.data;

  const methods = useMemo(() => {
    const set = new Set<string>();
    data?.byCashier.forEach(c => Object.keys(c.byMethod).forEach(m => set.add(m)));
    return [...set].sort((a, b) => Object.keys(METHOD_LABEL).indexOf(a) - Object.keys(METHOD_LABEL).indexOf(b));
  }, [data]);

  const chartData = useMemo(
    () => (data?.byDay || []).map(d => ({ ...d, label: formatDate(`${d.day}T12:00:00`, { day: "2-digit", month: "short" }) })),
    [data],
  );

  const sources = Object.entries(data?.bySource || {}).sort((a, b) => b[1] - a[1]);
  const nonCashier = sources.filter(([s]) => s !== "CASHIER").reduce((a, [, v]) => a + v, 0);

  const exportCsv = () => {
    if (!data) return;
    downloadCsv(
      `recaudo_${range.from}_${range.to}.csv`,
      ["Cajero", "Nº pagos", "Total", ...methods.map(methodLabel)],
      data.byCashier.map(c => [c.name, c.count, c.total, ...methods.map(m => c.byMethod[m] || 0)]),
    );
  };

  return (
    <div className="space-y-4">
      <FilterBar>
        <DateRangeFields value={range} onChange={setRange} />
        <OrgSelect value={orgId} onChange={setOrgId} />
        <div className="flex gap-2 lg:col-span-2 lg:justify-end">
          <Button variant="outline" onClick={() => q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={`w-4 h-4 mr-2 ${q.isFetching ? "animate-spin" : ""}`} /> Actualizar
          </Button>
          <Button variant="outline" onClick={exportCsv} disabled={!data?.byCashier.length}>
            <Download className="w-4 h-4 mr-2" /> CSV
          </Button>
        </div>
      </FilterBar>

      {q.isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
      ) : q.isError ? (
        <Card><CardContent><ErrorState error={q.error} onRetry={() => q.refetch()} /></CardContent></Card>
      ) : data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Total recaudado" value={formatCOP(data.total)} sub="Pagos activos (sin saldo a favor)" icon={<Landmark className="w-4 h-4" />} />
            <Stat label="Nº de pagos" value={String(data.count)} />
            <Stat label="Pago promedio" value={formatCOP(data.count ? data.total / data.count : 0)} />
            <Stat label="Fuera de caja" value={formatCOP(nonCashier)} sub="Histórico, importado, etc." />
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Recaudo por cajero</CardTitle>
                <CardDescription>Quién recibió el dinero y por qué medio.</CardDescription>
              </CardHeader>
              <CardContent>
                {!data.byCashier.length ? <Empty text="No hay pagos en el periodo." /> : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Recibido por</TableHead>
                          <TableHead className="text-right">Pagos</TableHead>
                          {methods.map(m => <TableHead key={m} className="text-right whitespace-nowrap">{methodLabel(m)}</TableHead>)}
                          <TableHead className="text-right">Total</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.byCashier.map(c => (
                          <TableRow key={c.userId}>
                            <TableCell className="font-medium">{c.name}</TableCell>
                            <TableCell className="text-right">{c.count}</TableCell>
                            {methods.map(m => (
                              <TableCell key={m} className="text-right font-mono text-sm">{c.byMethod[m] ? formatCOP(c.byMethod[m]) : "—"}</TableCell>
                            ))}
                            <TableCell className="text-right font-mono font-semibold">{formatCOP(c.total)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Por origen</CardTitle>
                <CardDescription>Los pagos que no pasan por caja merecen revisión.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {!sources.length ? <Empty text="Sin datos." /> : sources.map(([s, v]) => {
                  const pct = data.total ? (v / data.total) * 100 : 0;
                  return (
                    <div key={s} className="space-y-1">
                      <div className="flex justify-between text-sm">
                        <span className={s === "CASHIER" ? "" : "font-medium text-warning"}>{sourceLabel(s)}</span>
                        <span className="font-mono">{formatCOP(v)}</span>
                      </div>
                      <div className="h-2 rounded-full bg-muted overflow-hidden">
                        <div className={`h-full ${s === "CASHIER" ? "bg-primary" : "bg-warning"}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Recaudo por día</CardTitle>
            </CardHeader>
            <CardContent>
              {!chartData.length ? <Empty text="No hay pagos en el periodo." /> : (
                <div className="grid gap-4 lg:grid-cols-3">
                  <div className="h-[260px] lg:col-span-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(220, 20%, 88%)" vertical={false} />
                        <XAxis dataKey="label" tick={{ fill: "hsl(220, 9%, 46%)", fontSize: 11 }} />
                        <YAxis tickFormatter={shortCOP} tick={{ fill: "hsl(220, 9%, 46%)", fontSize: 11 }} width={56} />
                        <Tooltip
                          formatter={(v: number) => [formatCOP(v), "Recaudo"]}
                          labelFormatter={(l: string) => `Día ${l}`}
                          contentStyle={{ borderRadius: 8, fontSize: 12 }}
                        />
                        <Bar dataKey="total" fill="#1565C0" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="max-h-[260px] overflow-y-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Día</TableHead>
                          <TableHead className="text-right">Pagos</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {[...data.byDay].reverse().map(d => (
                          <TableRow key={d.day}>
                            <TableCell className="text-sm whitespace-nowrap">{formatDate(`${d.day}T12:00:00`, { weekday: "short", day: "2-digit", month: "short" })}</TableCell>
                            <TableCell className="text-right text-sm">{d.count}</TableCell>
                            <TableCell className="text-right font-mono text-sm">{formatCOP(d.total)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 2. Pagos

function PagosTab({ range, setRange, orgId, setOrgId }: { range: Range; setRange: (r: Range) => void; orgId: string; setOrgId: (v: string) => void }) {
  const [search, setSearch] = useState("");
  const [method, setMethod] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [source, setSource] = useState(ALL);
  const [page, setPage] = useState(1);
  const [openPaymentId, setOpenPaymentId] = useState<number | null>(null);
  const debounced = useDebounced(search.trim());

  useEffect(() => setPage(1), [debounced, method, status, source, range.from, range.to, orgId]);

  const q = usePaymentsList({
    search: debounced || undefined,
    method: method !== ALL ? method : undefined,
    status: status !== ALL ? status : undefined,
    source: source !== ALL ? source : undefined,
    from: range.from || undefined,
    to: range.to || undefined,
    organizationId: orgId !== ALL ? Number(orgId) : undefined,
    page,
    limit: 50,
  });
  useErrorToast(q.error, "Error al cargar los pagos");

  return (
    <div className="space-y-4">
      <FilterBar>
        <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
          <Label htmlFor="pay-search">Buscar</Label>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input id="pay-search" className="pl-8" placeholder="Recibo, estudiante, referencia" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </div>
        <DateRangeFields value={range} onChange={setRange} />
        <OrgSelect value={orgId} onChange={setOrgId} />
        <div className="space-y-1.5">
          <Label>Medio</Label>
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos los medios</SelectItem>
              {Object.entries(METHOD_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Estado</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos</SelectItem>
              <SelectItem value="ACTIVE">Activos</SelectItem>
              <SelectItem value="VOIDED">Anulados</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Origen</Label>
          <Select value={source} onValueChange={setSource}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos los orígenes</SelectItem>
              {Object.entries(SOURCE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </FilterBar>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Pagos registrados</CardTitle>
          <CardDescription>
            {q.data ? <>Total activo en el filtro: <b className="font-mono">{formatCOP(q.data.totalAmount)}</b> · </> : null}
            Haga clic en una fila para ver el recibo.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {q.isLoading ? <LoadingRows /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data?.payments.length ? (
            <Empty text="No hay pagos con estos filtros." />
          ) : (
            <>
              <div className={`overflow-x-auto ${q.isFetching ? "opacity-60" : ""}`}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Recibo</TableHead>
                      <TableHead>Estudiante</TableHead>
                      <TableHead>Medio</TableHead>
                      <TableHead>Referencia</TableHead>
                      <TableHead>Recibido por</TableHead>
                      <TableHead className="text-right">Valor</TableHead>
                      <TableHead>Estado</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {q.data.payments.map((p: Payment) => (
                      <TableRow
                        key={p.id}
                        className={`cursor-pointer ${p.status === "VOIDED" ? "text-muted-foreground" : ""}`}
                        onClick={() => setOpenPaymentId(p.id)}
                      >
                        <TableCell className="text-sm whitespace-nowrap">{formatDateTime(p.paidAt)}</TableCell>
                        <TableCell className="font-mono text-sm whitespace-nowrap">{p.receipt?.receiptNumber || "—"}</TableCell>
                        <TableCell className="text-sm min-w-[160px]">
                          {studentFullName(p.student)}
                          {p.source && p.source !== "CASHIER" && (
                            <Badge variant="outline" className="ml-2 text-[10px] bg-warning/10 text-warning border-warning/20">{sourceLabel(p.source)}</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-sm whitespace-nowrap">{methodLabel(p.method)}{p.bank ? ` · ${p.bank}` : ""}</TableCell>
                        <TableCell className="font-mono text-xs">{p.reference || "—"}</TableCell>
                        <TableCell className="text-sm">{p.receivedBy?.name || "—"}</TableCell>
                        <TableCell className={`text-right font-mono whitespace-nowrap ${p.status === "VOIDED" ? "line-through" : "font-semibold"}`}>{formatCOP(p.amount)}</TableCell>
                        <TableCell><PaymentStatusBadge status={p.status} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pager page={page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} />
            </>
          )}
        </CardContent>
      </Card>

      <ReceiptDialog paymentId={openPaymentId} open={!!openPaymentId} onOpenChange={o => !o && setOpenPaymentId(null)} />
    </div>
  );
}

// ------------------------------------------------------------------ 3. Anulaciones

interface VoidedRow {
  id: number;
  amount: number;
  method: string;
  paidAt: string;
  voidedAt: string | null;
  voidReason: string | null;
  source?: string;
  receipt?: { receiptNumber: string } | null;
  student?: { id: number; name: string; lastName?: string | null } | null;
  receivedBy?: { id: number; name: string } | null;
  requestedBy?: string;
  approvedBy?: string;
  requestId?: number;
}

const samePerson = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

function AnulacionesTab({ range, setRange }: { range: Range; setRange: (r: Range) => void }) {
  const q = useVoidedPayments({ from: range.from || undefined, to: range.to || undefined });
  useErrorToast(q.error, "Error al cargar las anulaciones");
  const [openPaymentId, setOpenPaymentId] = useState<number | null>(null);
  const rows = (q.data || []) as VoidedRow[];
  const flagged = rows.filter(r => samePerson(r.receivedBy?.name, r.requestedBy));
  const total = rows.reduce((s, r) => s + r.amount, 0);

  const exportCsv = () =>
    downloadCsv(
      `anulaciones_${range.from}_${range.to}.csv`,
      ["Recibo", "Estudiante", "Valor", "Cobró", "Solicitó", "Aprobó", "Motivo", "Fecha pago", "Fecha anulación", "Misma persona cobró y solicitó"],
      rows.map(r => [
        r.receipt?.receiptNumber || "", studentFullName(r.student), r.amount, r.receivedBy?.name || "", r.requestedBy || "", r.approvedBy || "",
        r.voidReason || "", formatDateTime(r.paidAt), formatDateTime(r.voidedAt), samePerson(r.receivedBy?.name, r.requestedBy) ? "SÍ" : "",
      ]),
    );

  return (
    <div className="space-y-4">
      <FilterBar>
        <DateRangeFields value={range} onChange={setRange} />
        <div className="flex gap-2 lg:col-span-3 lg:justify-end">
          <Button variant="outline" onClick={() => q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={`w-4 h-4 mr-2 ${q.isFetching ? "animate-spin" : ""}`} /> Actualizar
          </Button>
          <Button variant="outline" onClick={exportCsv} disabled={!rows.length}><Download className="w-4 h-4 mr-2" /> CSV</Button>
        </div>
      </FilterBar>

      {!q.isLoading && !q.isError && (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <Stat label="Pagos anulados" value={String(rows.length)} icon={<Ban className="w-4 h-4" />} />
          <Stat label="Valor anulado" value={formatCOP(total)} />
          <div className={`stat-card !p-4 ${flagged.length ? "!border-destructive/40 bg-destructive/5" : ""}`}>
            <p className="text-sm text-muted-foreground">Cobró y solicitó la misma persona</p>
            <p className={`text-xl font-bold font-mono mt-1 ${flagged.length ? "text-destructive" : "text-foreground"}`}>{flagged.length}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{flagged.length ? "Revise estos casos con detalle" : "Sin casos"}</p>
          </div>
        </div>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Pagos anulados</CardTitle>
          <CardDescription>
            Un pago nunca se borra: se anula con solicitud y aprobación. Las filas en rojo son anulaciones pedidas por la misma persona que recibió el dinero.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {q.isLoading ? <LoadingRows /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !rows.length ? (
            <Empty text="No hay anulaciones en el periodo." />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Recibo</TableHead>
                    <TableHead>Estudiante</TableHead>
                    <TableHead className="text-right">Valor</TableHead>
                    <TableHead>Cobró</TableHead>
                    <TableHead>Solicitó</TableHead>
                    <TableHead>Aprobó</TableHead>
                    <TableHead>Motivo</TableHead>
                    <TableHead>Anulado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(r => {
                    const flag = samePerson(r.receivedBy?.name, r.requestedBy);
                    return (
                      <TableRow key={r.id} className={`cursor-pointer ${flag ? "bg-destructive/5 hover:bg-destructive/10" : ""}`} onClick={() => setOpenPaymentId(r.id)}>
                        <TableCell className="font-mono text-sm whitespace-nowrap">{r.receipt?.receiptNumber || "—"}</TableCell>
                        <TableCell className="text-sm min-w-[150px]">{studentFullName(r.student)}</TableCell>
                        <TableCell className="text-right font-mono whitespace-nowrap">{formatCOP(r.amount)}</TableCell>
                        <TableCell className={`text-sm ${flag ? "font-semibold text-destructive" : ""}`}>{r.receivedBy?.name || "—"}</TableCell>
                        <TableCell className="text-sm">
                          <span className={flag ? "font-semibold text-destructive" : ""}>{r.requestedBy || <span className="text-muted-foreground">Sin solicitud</span>}</span>
                          {flag && (
                            <Badge variant="outline" className="ml-1 mt-1 text-[10px] bg-destructive/10 text-destructive border-destructive/30 whitespace-nowrap">
                              <AlertTriangle className="w-3 h-3 mr-1" /> Misma persona
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-sm">{r.approvedBy || <span className="text-muted-foreground">—</span>}</TableCell>
                        <TableCell className="text-sm max-w-[260px]"><span className="line-clamp-2">{r.voidReason || "—"}</span></TableCell>
                        <TableCell className="text-sm whitespace-nowrap">{formatDateTime(r.voidedAt)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <ReceiptDialog paymentId={openPaymentId} open={!!openPaymentId} onOpenChange={o => !o && setOpenPaymentId(null)} />
    </div>
  );
}

// ------------------------------------------------------------------ 4. Consecutivos

function GapList({ gaps, series }: { gaps: number[]; series: string }) {
  const MAX = 60;
  return (
    <div className="flex flex-wrap gap-1">
      {gaps.slice(0, MAX).map(n => (
        <span key={n} className="rounded border border-destructive/30 bg-destructive/10 px-1.5 py-0.5 font-mono text-xs text-destructive">
          {series}-{String(n).padStart(5, "0")}
        </span>
      ))}
      {gaps.length > MAX && <span className="text-xs text-destructive self-center">y {gaps.length - MAX} más…</span>}
    </div>
  );
}

function ConsecutivosTab() {
  const q = useReceiptSequence();
  useErrorToast(q.error, "Error al verificar el consecutivo");
  const series = q.data?.series || [];
  const totalGaps = series.reduce((s, x) => s + x.gaps.length, 0);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button variant="outline" onClick={() => q.refetch()} disabled={q.isFetching}>
          <RefreshCw className={`w-4 h-4 mr-2 ${q.isFetching ? "animate-spin" : ""}`} /> Verificar de nuevo
        </Button>
      </div>

      {q.isLoading ? <Skeleton className="h-32 w-full rounded-xl" /> : q.isError ? (
        <Card><CardContent><ErrorState error={q.error} onRetry={() => q.refetch()} /></CardContent></Card>
      ) : q.data && (
        <>
          {q.data.ok ? (
            <div className="rounded-xl border border-green-300 bg-green-50 p-6 flex items-center gap-4">
              <CheckCircle2 className="w-12 h-12 text-green-600 shrink-0" />
              <div>
                <p className="text-2xl font-black text-green-700">Sin huecos</p>
                <p className="text-sm text-green-800">
                  Todos los recibos emitidos existen en la base de datos ({series.reduce((s, x) => s + x.count, 0)} recibos en {series.length} series).
                  Los anulados siguen contando: un recibo nunca se borra.
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-red-300 bg-red-50 p-6 space-y-2">
              <div className="flex items-center gap-4">
                <ShieldX className="w-12 h-12 text-red-600 shrink-0" />
                <div>
                  <p className="text-2xl font-black text-red-700">¡Faltan {totalGaps} recibos en el consecutivo!</p>
                  <p className="text-sm text-red-800">
                    El sistema no permite borrar recibos. <b>Un número faltante significa que alguien borró un recibo directamente en la base de datos.</b>{" "}
                    Revise con el administrador del servidor y compare con las copias impresas de la institución.
                  </p>
                </div>
              </div>
            </div>
          )}

          {!series.length ? <Card><CardContent><Empty text="Aún no se han emitido recibos." /></CardContent></Card> : (
            <div className="grid gap-4 md:grid-cols-2">
              {series.map(s => (
                <Card key={s.series} className={s.gaps.length ? "border-destructive/40" : ""}>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-base font-mono flex items-center gap-2"><Hash className="w-4 h-4" />{s.series}</CardTitle>
                      {s.gaps.length
                        ? <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/30">{s.gaps.length} huecos</Badge>
                        : <Badge variant="outline" className="bg-success/10 text-success border-success/20">Completo</Badge>}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-muted/50 p-2">
                        <p className="text-xs text-muted-foreground">Recibos</p>
                        <p className="font-mono font-bold">{s.count}</p>
                      </div>
                      <div className="rounded-lg bg-muted/50 p-2">
                        <p className="text-xs text-muted-foreground">Anulados</p>
                        <p className="font-mono font-bold">{s.voided}</p>
                      </div>
                      <div className="rounded-lg bg-muted/50 p-2">
                        <p className="text-xs text-muted-foreground">Último emitido</p>
                        <p className="font-mono font-bold">{s.lastIssued}</p>
                      </div>
                    </div>
                    {s.gaps.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs font-medium text-destructive">Números faltantes:</p>
                        <GapList gaps={s.gaps} series={s.series} />
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 5. Bitácora

function JsonBlock({ title, value }: { title: string; value: unknown }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-semibold text-muted-foreground mb-1">{title}</p>
      {value === null || value === undefined ? (
        <p className="text-xs text-muted-foreground italic">—</p>
      ) : (
        <pre className="max-h-72 overflow-auto rounded-md bg-muted p-2 text-[11px] leading-snug whitespace-pre-wrap break-all">{JSON.stringify(value, null, 2)}</pre>
      )}
    </div>
  );
}

type ChainState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; checked: number }
  | { status: "bad"; checked: number; brokenAtId?: number; reason?: string };

function ChainVerifier() {
  const { toast } = useToast();
  const [state, setState] = useState<ChainState>({ status: "idle" });

  const run = async () => {
    setState({ status: "loading" });
    try {
      const r = await verifyAuditChain();
      setState(r.ok ? { status: "ok", checked: r.checked } : { status: "bad", checked: r.checked, brokenAtId: r.brokenAtId, reason: r.reason });
    } catch (e) {
      setState({ status: "idle" });
      toast({ title: "No se pudo verificar la bitácora", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    }
  };

  return (
    <div className="space-y-2">
      <Button onClick={run} disabled={state.status === "loading"} variant="outline">
        {state.status === "loading" ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ShieldCheck className="w-4 h-4 mr-2" />}
        Verificar integridad
      </Button>
      {state.status === "ok" && (
        <div className="flex items-center gap-2 rounded-lg border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">
          <CheckCircle2 className="w-5 h-5 text-green-600" />
          <span><b>Cadena íntegra</b> ({state.checked} registros). Nadie ha modificado ni borrado entradas de la bitácora.</span>
        </div>
      )}
      {state.status === "bad" && (
        <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
          <ShieldX className="w-5 h-5 text-red-600 shrink-0" />
          <span>
            <b>Bitácora alterada en el registro #{state.brokenAtId ?? "?"}</b>: {state.reason || "el hash no coincide"}. Alguien modificó o borró
            registros directamente en la base de datos ({state.checked} registros revisados).
          </span>
        </div>
      )}
    </div>
  );
}

function BitacoraTab() {
  const [search, setSearch] = useState("");
  const [action, setAction] = useState(ALL);
  const [entityType, setEntityType] = useState(ALL);
  const [range, setRange] = useState<Range>({ from: "", to: "" });
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<number | null>(null);
  const debounced = useDebounced(search.trim());

  useEffect(() => setPage(1), [debounced, action, entityType, range.from, range.to]);

  const q = useAuditLog({
    search: debounced || undefined,
    action: action !== ALL ? action : undefined,
    entityType: entityType !== ALL ? entityType : undefined,
    from: range.from || undefined,
    to: range.to || undefined,
    page,
  });
  useErrorToast(q.error, "Error al cargar la bitácora");

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-6 flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div className="text-sm text-muted-foreground max-w-xl">
            Cada acción financiera queda registrada y encadenada con un código (hash) del registro anterior. Si alguien edita o borra
            una fila directamente en la base de datos, la verificación lo detecta.
          </div>
          <ChainVerifier />
        </CardContent>
      </Card>

      <FilterBar>
        <div className="space-y-1.5">
          <Label htmlFor="audit-search">Buscar en el resumen</Label>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input id="audit-search" className="pl-8" placeholder="Ej. REC-MIN, anulación" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label>Acción</Label>
          <Select value={action} onValueChange={setAction}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todas las acciones</SelectItem>
              {Object.entries(ACTION_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Entidad</Label>
          <Select value={entityType} onValueChange={setEntityType}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todas las entidades</SelectItem>
              {Object.entries(ENTITY_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <DateRangeFields value={range} onChange={setRange} />
      </FilterBar>

      <Card>
        <CardContent className="pt-6">
          {q.isLoading ? <LoadingRows n={8} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data?.logs.length ? (
            <Empty text="No hay registros con estos filtros." />
          ) : (
            <>
              <div className={`overflow-x-auto ${q.isFetching ? "opacity-60" : ""}`}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8" />
                      <TableHead>Fecha</TableHead>
                      <TableHead>Usuario</TableHead>
                      <TableHead>Acción</TableHead>
                      <TableHead>Entidad</TableHead>
                      <TableHead>Resumen</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {q.data.logs.map((l: AuditLogEntry) => {
                      const a = ACTION_LABEL[l.action];
                      const isOpen = expanded === l.id;
                      const hasDetail = l.before != null || l.after != null || !!l.ip;
                      return (
                        <Fragment key={l.id}>
                          <TableRow className={hasDetail ? "cursor-pointer" : ""} onClick={() => hasDetail && setExpanded(isOpen ? null : l.id)}>
                            <TableCell className="text-muted-foreground">
                              {hasDetail && (isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />)}
                            </TableCell>
                            <TableCell className="text-sm whitespace-nowrap">{formatDateTime(l.createdAt)}</TableCell>
                            <TableCell className="text-sm">
                              <p className="font-medium">{l.userName || "Sistema"}</p>
                              {l.userRole && <p className="text-xs text-muted-foreground">{ROLE_LABEL[l.userRole] || l.userRole}</p>}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className={a?.className || "bg-muted text-muted-foreground"}>{a?.label || l.action}</Badge>
                            </TableCell>
                            <TableCell className="text-sm whitespace-nowrap">
                              {ENTITY_LABEL[l.entityType] || l.entityType}
                              {l.entityId != null && <span className="font-mono text-muted-foreground"> #{l.entityId}</span>}
                            </TableCell>
                            <TableCell className="text-sm min-w-[260px]">{l.summary}</TableCell>
                          </TableRow>
                          {isOpen && (
                            <TableRow className="bg-muted/30 hover:bg-muted/30">
                              <TableCell />
                              <TableCell colSpan={5}>
                                <div className="grid gap-3 md:grid-cols-2 py-2">
                                  <JsonBlock title="Antes" value={l.before} />
                                  <JsonBlock title="Después" value={l.after} />
                                </div>
                                <p className="text-[11px] text-muted-foreground font-mono break-all">
                                  Registro #{l.id}{l.ip ? ` · IP ${l.ip}` : ""} · hash {l.hash.slice(0, 16)}…
                                </p>
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <Pager page={page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ Página

function NoAccess() {
  return (
    <MainLayout>
      <Card className="max-w-lg mx-auto mt-10">
        <CardContent className="py-10 text-center space-y-2">
          <ShieldAlert className="w-10 h-10 mx-auto text-muted-foreground" />
          <p className="font-semibold">No tiene permiso para ver esta sección</p>
          <p className="text-sm text-muted-foreground">Control y auditoría es para administración y contabilidad.</p>
        </CardContent>
      </Card>
    </MainLayout>
  );
}

function ControlContent() {
  const { user } = useAuth();
  const { selectedOrgId } = useOrganization();
  const [range, setRange] = useState<Range>(() => ({ from: daysAgo(30), to: isoDate(new Date()) }));
  const [orgFilter, setOrgFilter] = useState<string | null>(null);
  const orgId = orgFilter ?? (selectedOrgId ? String(selectedOrgId) : ALL);
  const showAudit = can(user?.role, "AUDIT_VIEW");

  return (
    <MainLayout>
      <div className="space-y-6 animate-fade-in">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-heading font-bold text-foreground">Control y auditoría</h1>
            <p className="text-muted-foreground mt-1">Recaudo, pagos, anulaciones, consecutivo de recibos y bitácora de cambios</p>
          </div>
          <Button variant="outline" asChild>
            <Link to="/caja"><Vault className="w-4 h-4 mr-2" /> Cierres de caja</Link>
          </Button>
        </div>

        <Tabs defaultValue="recaudo" className="space-y-4">
          <TabsList className="bg-muted/50 flex-wrap h-auto">
            <TabsTrigger value="recaudo">Recaudo</TabsTrigger>
            <TabsTrigger value="pagos">Pagos</TabsTrigger>
            <TabsTrigger value="anulaciones">Anulaciones</TabsTrigger>
            <TabsTrigger value="consecutivos">Consecutivos</TabsTrigger>
            {showAudit && <TabsTrigger value="bitacora"><FileSearch className="w-4 h-4 mr-1" /> Bitácora</TabsTrigger>}
          </TabsList>

          <TabsContent value="recaudo">
            <RecaudoTab range={range} setRange={setRange} orgId={orgId} setOrgId={setOrgFilter} />
          </TabsContent>
          <TabsContent value="pagos">
            <PagosTab range={range} setRange={setRange} orgId={orgId} setOrgId={setOrgFilter} />
          </TabsContent>
          <TabsContent value="anulaciones">
            <AnulacionesTab range={range} setRange={setRange} />
          </TabsContent>
          <TabsContent value="consecutivos">
            <ConsecutivosTab />
          </TabsContent>
          {showAudit && (
            <TabsContent value="bitacora">
              <BitacoraTab />
            </TabsContent>
          )}
        </Tabs>
      </div>
    </MainLayout>
  );
}

export default function Control() {
  const { user } = useAuth();
  if (!can(user?.role, "FIN_VIEW")) return <NoAccess />;
  return <ControlContent />;
}
