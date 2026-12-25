/**
 * Cartera: cuentas por cobrar por edades y listado de morosos.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { MainLayout } from "@/components/layout/MainLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Download, Gavel, Loader2, MessageCircle, Printer,
  RefreshCw, Search, ShieldAlert, Users, Wallet,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganization } from "@/contexts/OrganizationContext";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/services/api";
import { useAging, useApplySurcharges, type AgingRow } from "@/hooks/useFinanceOps";
import {
  can, downloadCsv, escapeHtml, formatCOP, formatDate, formatDateTime, openPrintWindow, orgHeader, printHtml, studentFullName,
} from "@/lib/finance";
import type { ClassInfo } from "@/types";

// ------------------------------------------------------------------ Tipos y utilidades

interface AgingStudent {
  id: number;
  name: string;
  lastName?: string | null;
  admissionNo?: string | null;
  numeroIdentificacion?: string | null;
  class?: { id: number; name: string } | null;
  section?: { name: string } | null;
  organization?: { id: number; name: string } | null;
}

const BUCKETS = [
  { key: "notDue", label: "Por vencer", tone: "text-muted-foreground", bar: "bg-slate-300" },
  { key: "d1_30", label: "1-30 días", tone: "text-amber-600", bar: "bg-amber-400" },
  { key: "d31_60", label: "31-60 días", tone: "text-orange-600", bar: "bg-orange-500" },
  { key: "d61_90", label: "61-90 días", tone: "text-red-600", bar: "bg-red-500" },
  { key: "d90p", label: "+90 días", tone: "text-red-800", bar: "bg-red-800" },
] as const;
type BucketKey = (typeof BUCKETS)[number]["key"];

type SortKey = "overdue" | "days" | "total" | "name";

const ALL = "all";

const studentOf = (r: AgingRow) => r.student as AgingStudent;

function waLink(phone: string | null, message: string) {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("57")) digits = digits.slice(2);
  if (digits.length !== 10) return null;
  return `https://wa.me/57${digits}?text=${encodeURIComponent(message)}`;
}

function reminderMessage(r: AgingRow, orgName: string) {
  const s = studentOf(r);
  const greet = r.contactName ? `Buen día, ${r.contactName}.` : "Buen día.";
  return [
    `${greet} Le saludamos de ${orgName}.`,
    `Le recordamos amablemente que ${studentFullName(s)} presenta un saldo vencido de ${formatCOP(r.overdueTotal)}` +
      (r.oldestOverdue ? ` (cuota más antigua: ${r.oldestOverdue}, ${r.maxDaysOverdue} días de mora).` : "."),
    "Puede realizar su pago en la caja de la institución o por los medios autorizados. Recuerde exigir siempre su recibo con código QR.",
    "Si ya realizó el pago, por favor envíenos el soporte para verificarlo. ¡Muchas gracias!",
  ].join(" ");
}

function useErrorToast(error: unknown, title: string) {
  const { toast } = useToast();
  const message = error instanceof Error ? error.message : null;
  useEffect(() => {
    if (message) toast({ title, description: message, variant: "destructive" });
  }, [message, title, toast]);
}

// ------------------------------------------------------------------ Componentes

function NoAccess() {
  return (
    <MainLayout>
      <Card className="max-w-lg mx-auto mt-10">
        <CardContent className="py-10 text-center space-y-2">
          <ShieldAlert className="w-10 h-10 mx-auto text-muted-foreground" />
          <p className="font-semibold">No tiene permiso para ver la cartera</p>
          <p className="text-sm text-muted-foreground">Esta sección es para administración y contabilidad.</p>
        </CardContent>
      </Card>
    </MainLayout>
  );
}

function KpiCard({ label, value, sub, tone, highlight }: { label: string; value: string; sub?: string; tone?: string; highlight?: boolean }) {
  return (
    <div className={`rounded-xl p-4 shadow-md border ${highlight ? "bg-gradient-orange text-white border-transparent" : "bg-card border-border/50"}`}>
      <p className={`text-xs ${highlight ? "text-white/80" : "text-muted-foreground"}`}>{label}</p>
      <p className={`text-lg xl:text-xl font-bold font-mono mt-1 ${highlight ? "text-white" : tone || "text-foreground"}`}>{value}</p>
      {sub && <p className={`text-xs mt-0.5 ${highlight ? "text-white/80" : "text-muted-foreground"}`}>{sub}</p>}
    </div>
  );
}

function BucketBar({ totals }: { totals: Record<string, number> }) {
  const total = totals.total || 0;
  if (!total) return null;
  return (
    <div className="space-y-2">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
        {BUCKETS.map(b => {
          const pct = ((totals[b.key] || 0) / total) * 100;
          return pct > 0 ? <div key={b.key} className={b.bar} style={{ width: `${pct}%` }} title={`${b.label}: ${formatCOP(totals[b.key])}`} /> : null;
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {BUCKETS.map(b => (
          <span key={b.key} className="flex items-center gap-1.5">
            <span className={`inline-block h-2 w-2 rounded-full ${b.bar}`} />
            {b.label} · {Math.round(((totals[b.key] || 0) / total) * 100)}%
          </span>
        ))}
      </div>
    </div>
  );
}

function SortHeader({ label, col, sort, dir, onSort, className }: {
  label: string; col: SortKey; sort: SortKey; dir: "asc" | "desc"; onSort: (c: SortKey) => void; className?: string;
}) {
  const Icon = sort !== col ? ArrowUpDown : dir === "desc" ? ArrowDown : ArrowUp;
  return (
    <TableHead className={className}>
      <button type="button" onClick={() => onSort(col)} className="inline-flex items-center gap-1 hover:text-foreground">
        {label} <Icon className="w-3 h-3" />
      </button>
    </TableHead>
  );
}

function ContactCell({ row, orgName }: { row: AgingRow; orgName: string }) {
  const link = row.overdueTotal > 0 ? waLink(row.contactPhone, reminderMessage(row, orgName)) : null;
  return (
    <div className="min-w-[150px]">
      <p className="text-sm truncate max-w-[180px]">{row.contactName || <span className="text-muted-foreground">Sin acudiente</span>}</p>
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground font-mono">{row.contactPhone || "Sin teléfono"}</span>
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md bg-green-600/10 px-1.5 py-0.5 text-xs font-medium text-green-700 hover:bg-green-600/20"
            title="Enviar recordatorio de pago por WhatsApp"
          >
            <MessageCircle className="w-3 h-3" /> WhatsApp
          </a>
        )}
      </div>
    </div>
  );
}

function ByClassCard({ data, loading }: { data?: Array<{ classId: number; className: string; organization: string; students: number; overdue: number; total: number }>; loading: boolean }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Resumen por curso / programa</CardTitle>
        <CardDescription>Estudiantes del listado agrupados por curso, ordenados por valor vencido.</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="h-32 w-full" />
        ) : !data?.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Sin datos para los filtros seleccionados.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Curso / programa</TableHead>
                  <TableHead>Institución</TableHead>
                  <TableHead className="text-right">Estudiantes</TableHead>
                  <TableHead className="text-right">Vencido</TableHead>
                  <TableHead className="text-right">Saldo total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map(c => (
                  <TableRow key={c.classId}>
                    <TableCell className="font-medium">{c.className}</TableCell>
                    <TableCell className="text-muted-foreground text-sm">{c.organization}</TableCell>
                    <TableCell className="text-right">{c.students}</TableCell>
                    <TableCell className="text-right font-mono text-destructive">{formatCOP(c.overdue)}</TableCell>
                    <TableCell className="text-right font-mono">{formatCOP(c.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------ Recargos por mora

interface SurchargePreview {
  dryRun: true;
  count: number;
  total: number;
  items: Array<{ studentId: number; student: string; fee: string; dueDate: string; balance: number; surcharge: number }>;
}

function SurchargeDialog({ open, onOpenChange, defaultOrgId }: { open: boolean; onOpenChange: (o: boolean) => void; defaultOrgId: string }) {
  const { organizations } = useOrganization();
  const { toast } = useToast();
  const mutation = useApplySurcharges();
  const [minDays, setMinDays] = useState("30");
  const [mode, setMode] = useState<"fixed" | "percent">("fixed");
  const [value, setValue] = useState("");
  const [orgId, setOrgId] = useState(defaultOrgId);
  const [preview, setPreview] = useState<SurchargePreview | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setOrgId(defaultOrgId);
      setPreview(null);
    }
  }, [open, defaultOrgId]);

  // Cualquier cambio invalida la previsualización
  useEffect(() => setPreview(null), [minDays, mode, value, orgId]);

  const numValue = Number(value.replace(/[^\d.]/g, ""));
  const days = parseInt(minDays, 10);
  const valid = days >= 1 && numValue > 0 && (mode === "fixed" || numValue <= 100);
  const orgName = orgId === ALL ? "todas las instituciones" : organizations.find(o => String(o.id) === orgId)?.name || "";

  const body = (dryRun: boolean) => ({
    minDaysOverdue: days,
    ...(mode === "fixed" ? { amount: Math.round(numValue) } : { percent: numValue }),
    ...(orgId !== ALL ? { organizationId: Number(orgId) } : {}),
    dryRun,
  });

  const doPreview = () => {
    mutation.mutate(body(true), {
      onSuccess: data => setPreview(data as SurchargePreview),
      onError: (e: Error) => toast({ title: "No se pudo previsualizar", description: e.message, variant: "destructive" }),
    });
  };

  const doApply = () => {
    mutation.mutate(body(false), {
      onSuccess: data => {
        const created = (data as { created?: number }).created ?? 0;
        toast({ title: "Recargos aplicados", description: `Se crearon ${created} cuotas de recargo por mora.` });
        setConfirmOpen(false);
        onOpenChange(false);
      },
      onError: (e: Error) => {
        setConfirmOpen(false);
        toast({ title: "No se pudieron aplicar los recargos", description: e.message, variant: "destructive" });
      },
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[680px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Gavel className="w-5 h-5" /> Recargos por mora</DialogTitle>
            <DialogDescription>
              Crea <b>una cuota de recargo</b> por cada cuota con más de N días de vencida. Cada cuota vencida recibe recargo
              <b> una sola vez</b>: si ya tiene uno, se omite. Los recargos quedan registrados en la bitácora y pueden anularse con aprobación.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sc-days">Mínimo días de mora</Label>
              <Input id="sc-days" type="number" min={1} value={minDays} onChange={e => setMinDays(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Institución</Label>
              <Select value={orgId} onValueChange={setOrgId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todas las instituciones</SelectItem>
                  {organizations.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Tipo de recargo</Label>
              <RadioGroup value={mode} onValueChange={v => setMode(v as "fixed" | "percent")} className="flex gap-6">
                <label className="flex items-center gap-2 text-sm cursor-pointer"><RadioGroupItem value="fixed" /> Valor fijo por cuota</label>
                <label className="flex items-center gap-2 text-sm cursor-pointer"><RadioGroupItem value="percent" /> Porcentaje del saldo</label>
              </RadioGroup>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="sc-value">{mode === "fixed" ? "Valor del recargo (COP)" : "Porcentaje sobre el saldo vencido (%)"}</Label>
              <Input
                id="sc-value"
                inputMode="decimal"
                placeholder={mode === "fixed" ? "Ej. 20000" : "Ej. 5"}
                value={value}
                onChange={e => setValue(e.target.value)}
              />
              {mode === "fixed" && numValue > 0 && <p className="text-xs text-muted-foreground">{formatCOP(numValue)} por cada cuota vencida</p>}
              {mode === "percent" && numValue > 100 && <p className="text-xs text-destructive">El porcentaje no puede superar 100%.</p>}
            </div>
          </div>

          {preview && (
            <div className="rounded-lg border space-y-2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm">
                  <b>{preview.count}</b> recargos por <b className="font-mono">{formatCOP(preview.total)}</b> en {orgName}
                </p>
                {preview.count === 0 && <Badge variant="secondary">Nada por aplicar</Badge>}
              </div>
              {preview.count > 0 && (
                <div className="max-h-64 overflow-y-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Estudiante</TableHead>
                        <TableHead>Cuota</TableHead>
                        <TableHead>Venció</TableHead>
                        <TableHead className="text-right">Saldo</TableHead>
                        <TableHead className="text-right">Recargo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.items.map((it, i) => (
                        <TableRow key={i}>
                          <TableCell className="text-sm">{it.student}</TableCell>
                          <TableCell className="text-sm">{it.fee}</TableCell>
                          <TableCell className="text-sm">{formatDate(it.dueDate)}</TableCell>
                          <TableCell className="text-right font-mono text-sm">{formatCOP(it.balance)}</TableCell>
                          <TableCell className="text-right font-mono text-sm font-semibold">{formatCOP(it.surcharge)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button variant="secondary" onClick={doPreview} disabled={!valid || mutation.isPending}>
              {mutation.isPending && !confirmOpen ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Search className="w-4 h-4 mr-2" />}
              Previsualizar
            </Button>
            <Button variant="destructive" onClick={() => setConfirmOpen(true)} disabled={!preview || preview.count === 0 || mutation.isPending}>
              Aplicar recargos
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={o => !mutation.isPending && setConfirmOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Aplicar {preview?.count} recargos por {formatCOP(preview?.total)}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se crearán {preview?.count} cuotas nuevas de "Recargo por mora" en {orgName}, con vencimiento hoy. Esta acción queda
              registrada en la bitácora y solo puede revertirse anulando cada cuota con aprobación.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={e => { e.preventDefault(); doApply(); }}
              disabled={mutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {mutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Sí, aplicar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ------------------------------------------------------------------ Impresión

function printDebtors(rows: AgingRow[], orgLabel: string, filtersLabel: string, totals: { overdue: number; total: number }) {
  const h = orgHeader(orgLabel);
  const body = `
    <div class="head">
      <img src="/logo-horizontal.png" alt="">
      <div>
        <div class="org">${escapeHtml(h.name.toUpperCase())}</div>
        <div class="muted">${escapeHtml(h.city)}</div>
      </div>
      <div class="right">
        <div class="title">LISTADO DE MOROSOS</div>
        <div class="muted">Generado ${escapeHtml(formatDateTime(new Date()))}</div>
      </div>
    </div>
    <p class="filters">${escapeHtml(filtersLabel)} · ${rows.length} estudiantes</p>
    <table>
      <thead><tr>
        <th>#</th><th>Estudiante</th><th>Documento</th><th>Curso</th><th>Acudiente</th><th>Teléfono</th>
        <th class="num">Vencido</th><th class="num">Días</th><th>Cuota más antigua</th><th class="num">Saldo total</th>
      </tr></thead>
      <tbody>
        ${rows.map((r, i) => {
          const s = studentOf(r);
          return `<tr>
            <td>${i + 1}</td>
            <td>${escapeHtml(studentFullName(s))}</td>
            <td>${escapeHtml(s.numeroIdentificacion || s.admissionNo || "")}</td>
            <td>${escapeHtml(s.class?.name || "")}</td>
            <td>${escapeHtml(r.contactName || "")}</td>
            <td>${escapeHtml(r.contactPhone || "")}</td>
            <td class="num">${formatCOP(r.overdueTotal)}</td>
            <td class="num">${r.maxDaysOverdue}</td>
            <td>${escapeHtml(r.oldestOverdue || "")}</td>
            <td class="num">${formatCOP(r.total)}</td>
          </tr>`;
        }).join("")}
      </tbody>
      <tfoot><tr>
        <th colspan="6">TOTAL</th><th class="num">${formatCOP(totals.overdue)}</th><th></th><th></th><th class="num">${formatCOP(totals.total)}</th>
      </tr></tfoot>
    </table>`;
  const css = `
    @page { size: letter landscape; margin: 10mm; }
    .head { display: flex; align-items: center; gap: 12px; padding-bottom: 8px; border-bottom: 3px solid #1565C0; margin-bottom: 6px; }
    .head img { height: 34px; }
    .head .org { font-weight: 800; font-size: 14px; letter-spacing: 1px; color: #0D47A1; }
    .head .right { margin-left: auto; text-align: right; }
    .head .title { font-weight: 800; font-size: 13px; background: #F9A825; color: #0D47A1; padding: 3px 8px; border-radius: 4px; display: inline-block; }
    .filters { font-size: 10px; color: #555; margin-bottom: 6px; }
    tfoot th { border-top: 2px solid #222; }
    tbody tr:nth-child(even) td { background: #fafafa; }`;
  const win = openPrintWindow();
  if (!printHtml("Listado de morosos", body, css, win)) return false;
  return true;
}

// ------------------------------------------------------------------ Página

const PAGE_SIZE = 50;

function CarteraContent() {
  const { user } = useAuth();
  const { selectedOrgId, organizations } = useOrganization();
  const { toast } = useToast();

  const [orgFilter, setOrgFilter] = useState<string | null>(null);
  const orgId = orgFilter ?? (selectedOrgId ? String(selectedOrgId) : ALL);
  const [classId, setClassId] = useState(ALL);
  const [minDaysInput, setMinDaysInput] = useState("");
  const [minDays, setMinDays] = useState(0);
  const [onlyOverdue, setOnlyOverdue] = useState(true);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("overdue");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [surchargeOpen, setSurchargeOpen] = useState(false);

  // Debounce del filtro numérico para no consultar en cada tecla
  useEffect(() => {
    const t = setTimeout(() => setMinDays(Math.max(0, parseInt(minDaysInput, 10) || 0)), 400);
    return () => clearTimeout(t);
  }, [minDaysInput]);

  const classesQuery = useQuery({
    queryKey: ["classes", "cartera", orgId],
    queryFn: () => api.get<ClassInfo[]>(`/classes${orgId !== ALL ? `?organizationId=${orgId}` : ""}`),
  });

  const aging = useAging({
    organizationId: orgId !== ALL ? Number(orgId) : undefined,
    classId: classId !== ALL ? Number(classId) : undefined,
    minDaysOverdue: minDays || undefined,
    onlyOverdue: onlyOverdue || undefined,
  });
  useErrorToast(aging.error, "Error al cargar la cartera");

  useEffect(() => setPage(1), [orgId, classId, minDays, onlyOverdue, search, sort, dir]);

  const orgLabel = orgId === ALL ? "Todas las instituciones" : organizations.find(o => String(o.id) === orgId)?.name || "Institución";
  const className = classId === ALL ? null : classesQuery.data?.find(c => String(c.id) === classId)?.name;

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (aging.data?.rows || []).filter(r => {
      if (!q) return true;
      const s = studentOf(r);
      return `${studentFullName(s)} ${s.numeroIdentificacion || ""} ${s.admissionNo || ""} ${r.contactName || ""}`.toLowerCase().includes(q);
    });
    const val = (r: AgingRow) =>
      sort === "overdue" ? r.overdueTotal : sort === "days" ? r.maxDaysOverdue : sort === "total" ? r.total : 0;
    const sign = dir === "desc" ? -1 : 1;
    return [...list].sort((a, b) =>
      sort === "name"
        ? sign * studentFullName(studentOf(a)).localeCompare(studentFullName(studentOf(b)), "es")
        : sign * (val(a) - val(b)) || b.overdueTotal - a.overdueTotal,
    );
  }, [aging.data, search, sort, dir]);

  const sums = useMemo(
    () => rows.reduce((acc, r) => ({ overdue: acc.overdue + r.overdueTotal, total: acc.total + r.total }), { overdue: 0, total: 0 }),
    [rows],
  );

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const onSort = (c: SortKey) => {
    if (c === sort) setDir(d => (d === "desc" ? "asc" : "desc"));
    else {
      setSort(c);
      setDir(c === "name" ? "asc" : "desc");
    }
  };

  const filtersLabel = [
    orgLabel,
    className ? `Curso: ${className}` : "Todos los cursos",
    minDays ? `Mora ≥ ${minDays} días` : onlyOverdue ? "Solo con mora" : "Incluye cuotas por vencer",
    search ? `Búsqueda: "${search}"` : "",
  ].filter(Boolean).join(" · ");

  const exportCsv = () => {
    downloadCsv(
      `cartera_${new Date().toISOString().slice(0, 10)}.csv`,
      ["Estudiante", "Documento", "Institución", "Curso", "Acudiente", "Teléfono", "Por vencer", "1-30", "31-60", "61-90", "+90", "Total vencido", "Saldo total", "Días máx. mora", "Cuotas vencidas", "Cuota más antigua"],
      rows.map(r => {
        const s = studentOf(r);
        return [
          studentFullName(s), s.numeroIdentificacion || s.admissionNo || "", s.organization?.name || "", s.class?.name || "",
          r.contactName || "", r.contactPhone || "", r.notDue, r.d1_30, r.d31_60, r.d61_90, r.d90p, r.overdueTotal, r.total,
          r.maxDaysOverdue, r.overdueFees, r.oldestOverdue || "",
        ];
      }),
    );
  };

  const doPrint = () => {
    const debtors = rows.filter(r => r.overdueTotal > 0);
    if (!debtors.length) {
      toast({ title: "No hay morosos para imprimir con estos filtros" });
      return;
    }
    const s = debtors.reduce((acc, r) => ({ overdue: acc.overdue + r.overdueTotal, total: acc.total + r.total }), { overdue: 0, total: 0 });
    if (!printDebtors(debtors, orgId === ALL ? "" : orgLabel, filtersLabel, s)) {
      toast({ title: "El navegador bloqueó la ventana de impresión", description: "Permita ventanas emergentes para este sitio.", variant: "destructive" });
    }
  };

  const totals = aging.data?.totals || {};
  const isLoading = aging.isLoading;

  return (
    <MainLayout>
      <div className="space-y-6 animate-fade-in">
        {/* Encabezado */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-heading font-bold text-foreground">Cartera</h1>
            <p className="text-muted-foreground mt-1">Cuentas por cobrar por edades y listado de morosos</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => aging.refetch()} disabled={aging.isFetching}>
              <RefreshCw className={`w-4 h-4 mr-2 ${aging.isFetching ? "animate-spin" : ""}`} /> Actualizar
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={!rows.length}>
              <Download className="w-4 h-4 mr-2" /> Exportar CSV
            </Button>
            <Button variant="outline" size="sm" onClick={doPrint} disabled={!rows.length}>
              <Printer className="w-4 h-4 mr-2" /> Imprimir listado de morosos
            </Button>
            {can(user?.role, "FIN_CONFIG") && (
              <Button size="sm" onClick={() => setSurchargeOpen(true)}>
                <Gavel className="w-4 h-4 mr-2" /> Recargos por mora
              </Button>
            )}
          </div>
        </div>

        {/* Filtros */}
        <div className="bg-card rounded-xl border border-border p-4 shadow-card">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
            <div className="space-y-1.5">
              <Label>Institución</Label>
              <Select value={orgId} onValueChange={v => { setOrgFilter(v); setClassId(ALL); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todas las instituciones</SelectItem>
                  {organizations.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Curso / programa</Label>
              <Select value={classId} onValueChange={setClassId}>
                <SelectTrigger><SelectValue placeholder="Todos" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todos los cursos</SelectItem>
                  {(classesQuery.data || []).map(c => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="min-days">Mínimo días de mora</Label>
              <Input id="min-days" type="number" min={0} placeholder="0" value={minDaysInput} onChange={e => setMinDaysInput(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="search">Buscar estudiante</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input id="search" className="pl-8" placeholder="Nombre, documento, acudiente" value={search} onChange={e => setSearch(e.target.value)} />
              </div>
            </div>
            <div className="flex items-center gap-2 h-10">
              <Switch id="only-overdue" checked={onlyOverdue} onCheckedChange={setOnlyOverdue} />
              <Label htmlFor="only-overdue" className="cursor-pointer">Solo con mora</Label>
            </div>
          </div>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
          {isLoading
            ? Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-[86px] rounded-xl" />)
            : (
              <>
                {BUCKETS.map(b => (
                  <KpiCard key={b.key} label={b.label} value={formatCOP(totals[b.key as BucketKey])} tone={b.tone} />
                ))}
                <KpiCard label="Saldo total" value={formatCOP(totals.total)} sub={`Vencido: ${formatCOP((totals.total || 0) - (totals.notDue || 0))}`} />
                <KpiCard label="Nº de morosos" value={String(aging.data?.debtorsCount ?? 0)} sub="estudiantes con mora" highlight />
              </>
            )}
        </div>
        {!isLoading && aging.data && <BucketBar totals={totals} />}

        {/* Tabla por estudiante */}
        <Card>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base flex items-center gap-2"><Users className="w-4 h-4" /> Estudiantes con saldo</CardTitle>
                <CardDescription>
                  {rows.length} estudiantes · vencido {formatCOP(sums.overdue)} · saldo {formatCOP(sums.total)}
                  {aging.data?.generatedAt && <> · calculado {formatDateTime(aging.data.generatedAt)}</>}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
            ) : aging.isError ? (
              <div className="py-10 text-center space-y-3">
                <AlertTriangle className="w-8 h-8 mx-auto text-destructive" />
                <p className="text-sm text-muted-foreground">{(aging.error as Error).message}</p>
                <Button variant="outline" size="sm" onClick={() => aging.refetch()}>Reintentar</Button>
              </div>
            ) : !rows.length ? (
              <div className="py-12 text-center space-y-2">
                <Wallet className="w-10 h-10 mx-auto text-success" />
                <p className="font-medium">No hay estudiantes con saldo para estos filtros</p>
                <p className="text-sm text-muted-foreground">Pruebe quitar filtros o desactivar "Solo con mora".</p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <SortHeader label="Estudiante" col="name" sort={sort} dir={dir} onSort={onSort} />
                        <TableHead>Curso</TableHead>
                        <TableHead>Contacto</TableHead>
                        {BUCKETS.map(b => <TableHead key={b.key} className="text-right whitespace-nowrap">{b.label}</TableHead>)}
                        <SortHeader label="Total vencido" col="overdue" sort={sort} dir={dir} onSort={onSort} className="text-right whitespace-nowrap" />
                        <SortHeader label="Días mora" col="days" sort={sort} dir={dir} onSort={onSort} className="text-right whitespace-nowrap" />
                        <TableHead>Cuota más antigua</TableHead>
                        <SortHeader label="Saldo total" col="total" sort={sort} dir={dir} onSort={onSort} className="text-right whitespace-nowrap" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageRows.map(r => {
                        const s = studentOf(r);
                        return (
                          <TableRow key={s.id}>
                            <TableCell className="min-w-[180px]">
                              <Link to={`/estudiantes/${s.id}`} className="font-medium text-primary hover:underline">{studentFullName(s)}</Link>
                              <p className="text-xs text-muted-foreground font-mono">{s.numeroIdentificacion || s.admissionNo}</p>
                            </TableCell>
                            <TableCell className="text-sm whitespace-nowrap">
                              {s.class?.name || "—"}
                              {s.section?.name && <span className="text-muted-foreground"> · {s.section.name}</span>}
                            </TableCell>
                            <TableCell><ContactCell row={r} orgName={s.organization?.name || orgLabel} /></TableCell>
                            {BUCKETS.map(b => (
                              <TableCell key={b.key} className={`text-right font-mono text-sm whitespace-nowrap ${r[b.key] ? b.tone : "text-muted-foreground/50"}`}>
                                {r[b.key] ? formatCOP(r[b.key]) : "—"}
                              </TableCell>
                            ))}
                            <TableCell className="text-right font-mono font-semibold whitespace-nowrap text-destructive">
                              {r.overdueTotal ? formatCOP(r.overdueTotal) : "—"}
                            </TableCell>
                            <TableCell className="text-right">
                              {r.maxDaysOverdue > 0 ? (
                                <Badge variant="outline" className={r.maxDaysOverdue > 90 ? "border-red-300 bg-red-50 text-red-800" : r.maxDaysOverdue > 30 ? "border-orange-300 bg-orange-50 text-orange-700" : "border-amber-300 bg-amber-50 text-amber-700"}>
                                  {r.maxDaysOverdue} d
                                </Badge>
                              ) : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                            <TableCell className="text-sm max-w-[200px]">
                              <span className="line-clamp-2">{r.oldestOverdue || "—"}</span>
                              {r.overdueFees > 1 && <span className="text-xs text-muted-foreground">{r.overdueFees} cuotas vencidas</span>}
                            </TableCell>
                            <TableCell className="text-right font-mono whitespace-nowrap">{formatCOP(r.total)}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
                {pageCount > 1 && (
                  <div className="flex items-center justify-between pt-3 text-sm">
                    <span className="text-muted-foreground">Página {page} de {pageCount}</span>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</Button>
                      <Button variant="outline" size="sm" disabled={page >= pageCount} onClick={() => setPage(p => p + 1)}>Siguiente</Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <ByClassCard data={aging.data?.byClass} loading={isLoading} />
      </div>

      {can(user?.role, "FIN_CONFIG") && (
        <SurchargeDialog open={surchargeOpen} onOpenChange={setSurchargeOpen} defaultOrgId={orgId} />
      )}
    </MainLayout>
  );
}

export default function Cartera() {
  const { user } = useAuth();
  if (!can(user?.role, "FIN_VIEW")) return <NoAccess />;
  return <CarteraContent />;
}
