import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MainLayout } from "@/components/layout/MainLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertTriangle, Ban, CheckCircle2, ChevronLeft, ChevronRight, Clock, FileText, History, Inbox, Info,
  Loader2, Paperclip, Plus, ShieldAlert, ShieldCheck, XCircle,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/services/api";
import {
  checkReference, openAttachment, useApprovals, useApprove, useCancelApproval, useCreateApproval, useReject,
} from "@/hooks/useFinanceOps";
import {
  APPROVAL_STATUS, BANKS, FEE_STATUS, METHOD_LABEL, ROLE_LABEL, can, formatCOP, formatDate, formatDateTime, methodLabel,
} from "@/lib/finance";
import { StudentPicker } from "@/components/finance/StudentPicker";
import { AttachmentPicker } from "@/components/finance/AttachmentPicker";
import { ReasonDialog } from "@/components/finance/ReasonDialog";
import type { ApprovalRequest, ApprovalType, Attachment, Fee, Student } from "@/types";

// ============================================================ Tipos y utilidades

interface VoidPaymentPayload { paymentId: number }
interface VoidFeePayload { feeId: number }
interface VoidTransactionPayload { transactionId: number }
interface EditFeePayload { feeId: number; changes?: { amount?: number; dueDate?: string; description?: string; feeTypeId?: number } }
interface DiscountFeePayload { feeId: number; discount: number; discountReason?: string }
interface HistoricalPayload {
  studentId: number;
  allocations?: Array<{ feeId: number; amount: number }>;
  creditAmount?: number;
  method: string;
  bank?: string | null;
  reference?: string | null;
  payerName?: string | null;
  payerDocument?: string | null;
  paidAt: string;
  receivedByName?: string | null;
  notes?: string | null;
  claimId?: number | null;
}

const TYPE_LABEL: Record<ApprovalType, string> = {
  VOID_PAYMENT: "Anular pago / recibo",
  VOID_FEE: "Anular cuota",
  EDIT_FEE: "Modificar cuota",
  DISCOUNT_FEE: "Aplicar descuento",
  HISTORICAL_PAYMENT: "Registrar pago histórico",
  VOID_TRANSACTION: "Anular ingreso / egreso",
  VOID_ENROLLMENT: "Anular matrícula",
};

const TYPE_STYLE: Record<ApprovalType, string> = {
  VOID_PAYMENT: "bg-destructive/10 text-destructive border-destructive/20",
  VOID_FEE: "bg-destructive/10 text-destructive border-destructive/20",
  VOID_TRANSACTION: "bg-destructive/10 text-destructive border-destructive/20",
  EDIT_FEE: "bg-primary/10 text-primary border-primary/20",
  DISCOUNT_FEE: "bg-warning/10 text-warning border-warning/20",
  HISTORICAL_PAYMENT: "bg-success/10 text-success border-success/20",
  VOID_ENROLLMENT: "bg-destructive/10 text-destructive border-destructive/20",
};

const PAY_METHODS = ["CASH", "TRANSFER", "CARD", "CHECK"] as const;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Ocurrió un error inesperado");

const pad = (n: number) => String(n).padStart(2, "0");
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** "2026-12-01" → ISO al mediodía local (evita que la fecha cambie por zona horaria) */
const dateToIso = (d: string) => new Date(`${d}T12:00:00`).toISOString();

const typeLabelOf = (r: ApprovalRequest) => TYPE_LABEL[r.type] || r.typeLabel || r.type;

const feeBalance = (f: Fee) =>
  f.balance ?? Math.max(0, (f.netAmount ?? f.amount - (f.discount || 0)) - (f.totalPaid || 0));

const feeLabel = (f: Fee) =>
  `${f.description || f.feeType?.name || "Cuota"}${f.installmentNumber && !(f.description || "").includes("/") ? ` #${f.installmentNumber}` : ""}`;

/** Lo que pasa si se aprueba: se muestra antes de confirmar */
function consequenceOf(r: ApprovalRequest): string {
  switch (r.type) {
    case "VOID_PAYMENT":
      return "El recibo quedará ANULADO y la deuda que cubría vuelve a quedar pendiente. El dinero deja de contar en la caja y en los reportes de recaudo.";
    case "VOID_FEE":
      return "La cuota quedará ANULADA y dejará de cobrarse al estudiante. Esta acción no se puede deshacer.";
    case "EDIT_FEE":
      return "La cuota se modificará con los nuevos valores y el estado de cuenta del estudiante cambiará de inmediato.";
    case "DISCOUNT_FEE": {
      const p = r.payload as DiscountFeePayload;
      return `Se aplicará un descuento de ${formatCOP(p.discount)} a la cuota y su saldo pendiente se reducirá en ese valor.`;
    }
    case "HISTORICAL_PAYMENT": {
      const p = r.payload as HistoricalPayload;
      const total = (p.allocations || []).reduce((s, a) => s + a.amount, 0) + (p.creditAmount || 0);
      return `Se creará un pago REAL con recibo oficial por ${formatCOP(total)} con fecha ${formatDate(p.paidAt)}, abonado a las cuotas indicadas.${p.claimId ? " El reclamo vinculado quedará VALIDADO." : ""} Verifique los soportes antes de aprobar.`;
    }
    case "VOID_TRANSACTION":
      return "El ingreso/egreso quedará ANULADO y dejará de contar en los reportes financieros.";
    case "VOID_ENROLLMENT":
      return "La matrícula quedará ANULADA junto con sus cobros sin pagar. Si cerró una matrícula anterior, esa vuelve a quedar activa. Si venía de una inscripción en línea, la solicitud vuelve a «lista para matricular».";
    default:
      return "La solicitud se ejecutará de inmediato.";
  }
}

function useStudentFees(studentId: number | null, status: "UNPAID" | "ALL", enabled = true) {
  return useQuery({
    queryKey: ["fees", "approvals-page", status, studentId],
    queryFn: () => api.get<{ fees: Fee[] }>(`/fees?studentId=${studentId}&status=${status}&limit=${status === "ALL" ? 500 : 200}`),
    enabled: !!studentId && enabled,
    staleTime: 60_000,
  });
}

function useDebounced<T>(value: T, ms = 400) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ============================================================ Componentes pequeños

function StatusBadge({ status }: { status: string }) {
  const cfg = APPROVAL_STATUS[status] || { label: status, className: "" };
  return <Badge variant="outline" className={cfg.className}>{cfg.label}</Badge>;
}

function PesoInput({ value, onChange, max, disabled, id, placeholder = "0" }: {
  value: number; onChange: (v: number) => void; max?: number; disabled?: boolean; id?: string; placeholder?: string;
}) {
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
      <Input
        id={id}
        inputMode="numeric"
        className="pl-7 font-mono text-right"
        disabled={disabled}
        placeholder={placeholder}
        value={value ? value.toLocaleString("es-CO") : ""}
        onChange={e => {
          const n = Number(e.target.value.replace(/\D/g, "")) || 0;
          onChange(max !== undefined ? Math.min(n, max) : n);
        }}
      />
    </div>
  );
}

function Pager({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (p: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2">
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft className="w-4 h-4" />
      </Button>
      <span className="text-sm text-muted-foreground">Página {page} de {totalPages}</span>
      <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
        <ChevronRight className="w-4 h-4" />
      </Button>
    </div>
  );
}

function AttachmentButtons({ attachments }: { attachments?: Attachment[] }) {
  const { toast } = useToast();
  if (!attachments?.length) {
    return <p className="text-xs text-muted-foreground flex items-center gap-1"><Paperclip className="w-3.5 h-3.5" /> Sin soportes adjuntos</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {attachments.map(a => (
        <Button
          key={a.id}
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          onClick={() => openAttachment(a.id).catch(e => toast({ title: "No se pudo abrir", description: errMsg(e), variant: "destructive" }))}
        >
          <FileText className="w-3.5 h-3.5 mr-1.5" />
          <span className="max-w-[180px] truncate">{a.fileName}</span>
        </Button>
      ))}
    </div>
  );
}

function DetailRow({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex flex-col">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={strong ? "font-semibold" : "text-sm"}>{children}</span>
    </div>
  );
}

// ============================================================ Detalle según tipo

function HistoricalDetails({ p }: { p: HistoricalPayload }) {
  const [expanded, setExpanded] = useState(false);
  const allocs = p.allocations || [];
  const total = allocs.reduce((s, a) => s + a.amount, 0) + (p.creditAmount || 0);
  const feesQ = useStudentFees(p.studentId, "ALL", expanded);
  const feeMap = useMemo(() => new Map((feesQ.data?.fees || []).map(f => [f.id, f])), [feesQ.data]);

  return (
    <div className="rounded-lg bg-muted/30 p-3 space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <DetailRow label="Fecha del pago" strong>{formatDate(p.paidAt)}</DetailRow>
        <DetailRow label="Medio">{methodLabel(p.method)}</DetailRow>
        {p.bank && <DetailRow label="Banco">{p.bank}</DetailRow>}
        {p.reference && <DetailRow label="Referencia"><span className="font-mono">{p.reference}</span></DetailRow>}
        {p.payerName && <DetailRow label="Pagó">{p.payerName}{p.payerDocument ? ` · ${p.payerDocument}` : ""}</DetailRow>}
        <DetailRow label="Total" strong>{formatCOP(total)}</DetailRow>
      </div>
      {p.receivedByName && (
        <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-sm">
          <AlertTriangle className="w-4 h-4 text-warning mt-0.5 shrink-0" />
          <span>Recibido originalmente por: <b>{p.receivedByName}</b></span>
        </div>
      )}
      {p.claimId && <p className="text-xs text-muted-foreground">Proviene del reclamo de pago #{p.claimId}</p>}
      {p.notes && <p className="text-xs text-muted-foreground">Notas: {p.notes}</p>}
      <div>
        <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setExpanded(v => !v)}>
          {expanded ? "Ocultar distribución" : `Ver distribución (${allocs.length} cuota${allocs.length === 1 ? "" : "s"}${p.creditAmount ? " + saldo a favor" : ""})`}
        </Button>
        {expanded && (
          <div className="mt-2 rounded-md border bg-card overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead>Cuota</TableHead>
                  <TableHead>Vence</TableHead>
                  <TableHead className="text-right">Abono</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {allocs.map(a => {
                  const f = feeMap.get(a.feeId);
                  return (
                    <TableRow key={a.feeId}>
                      <TableCell className="text-sm">
                        {feesQ.isLoading ? <Skeleton className="h-4 w-32" /> : f ? feeLabel(f) : `Cuota #${a.feeId}`}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{f ? formatDate(f.dueDate) : "—"}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{formatCOP(a.amount)}</TableCell>
                    </TableRow>
                  );
                })}
                {!!p.creditAmount && (
                  <TableRow>
                    <TableCell className="text-sm" colSpan={2}>Saldo a favor</TableCell>
                    <TableCell className="text-right font-mono text-sm">{formatCOP(p.creditAmount)}</TableCell>
                  </TableRow>
                )}
                <TableRow className="bg-muted/30">
                  <TableCell className="font-semibold" colSpan={2}>Total</TableCell>
                  <TableCell className="text-right font-mono font-semibold">{formatCOP(total)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            {feesQ.isError && <p className="p-2 text-xs text-destructive">No se pudieron cargar los nombres de las cuotas.</p>}
          </div>
        )}
      </div>
    </div>
  );
}

function PayloadDetails({ r }: { r: ApprovalRequest }) {
  switch (r.type) {
    case "VOID_PAYMENT":
      return <p className="text-xs text-muted-foreground">Pago #{(r.payload as VoidPaymentPayload).paymentId}</p>;
    case "VOID_FEE":
      return <p className="text-xs text-muted-foreground">Cuota #{(r.payload as VoidFeePayload).feeId}</p>;
    case "VOID_TRANSACTION":
      return <p className="text-xs text-muted-foreground">Transacción #{(r.payload as VoidTransactionPayload).transactionId}</p>;
    case "VOID_ENROLLMENT":
      return <p className="text-xs text-muted-foreground">Matrícula #{(r.payload as { enrollmentId?: number }).enrollmentId}</p>;
    case "EDIT_FEE": {
      const c = (r.payload as EditFeePayload).changes || {};
      return (
        <div className="rounded-lg bg-muted/30 p-3 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Nuevos valores solicitados</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {c.amount !== undefined && <DetailRow label="Valor" strong>{formatCOP(c.amount)}</DetailRow>}
            {c.dueDate !== undefined && <DetailRow label="Vencimiento" strong>{formatDate(c.dueDate)}</DetailRow>}
            {c.description !== undefined && <DetailRow label="Descripción">{c.description || "—"}</DetailRow>}
            {c.feeTypeId !== undefined && <DetailRow label="Tipo de cuota">#{c.feeTypeId}</DetailRow>}
          </div>
        </div>
      );
    }
    case "DISCOUNT_FEE": {
      const p = r.payload as DiscountFeePayload;
      return (
        <div className="rounded-lg bg-muted/30 p-3 grid grid-cols-2 gap-3">
          <DetailRow label="Descuento" strong>{formatCOP(p.discount)}</DetailRow>
          {p.discountReason && <DetailRow label="Justificación">{p.discountReason}</DetailRow>}
        </div>
      );
    }
    case "HISTORICAL_PAYMENT":
      return <HistoricalDetails p={r.payload as HistoricalPayload} />;
    default:
      return null;
  }
}

// ============================================================ Tarjeta de solicitud

interface CardActions {
  userId?: number;
  isApprover: boolean;
  onApprove: (r: ApprovalRequest) => void;
  onReject: (r: ApprovalRequest) => void;
  onCancel: (r: ApprovalRequest) => void;
}

function ApprovalCard({ r, actions }: { r: ApprovalRequest; actions: CardActions }) {
  const own = r.requestedById === actions.userId;
  const pending = r.status === "PENDING";
  return (
    <div className={`bg-card rounded-xl border shadow-card p-4 space-y-3 ${pending ? "border-warning/40" : "border-border"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={TYPE_STYLE[r.type] || ""}>{typeLabelOf(r)}</Badge>
          <span className="text-xs text-muted-foreground">Solicitud #{r.id}</span>
          {own && <Badge variant="secondary" className="text-xs">Suya</Badge>}
        </div>
        <StatusBadge status={r.status} />
      </div>

      <p className="font-semibold text-foreground">{r.summary}</p>
      <blockquote className="border-l-2 border-muted-foreground/30 pl-3 text-sm italic text-muted-foreground">“{r.reason}”</blockquote>

      <PayloadDetails r={r} />

      <AttachmentButtons attachments={r.attachments} />

      <p className="text-xs text-muted-foreground">
        Solicitada por <b className="text-foreground">{r.requestedBy?.name || `usuario #${r.requestedById}`}</b>
        {r.requestedBy?.role ? ` (${ROLE_LABEL[r.requestedBy.role] || r.requestedBy.role})` : ""} · {formatDateTime(r.createdAt)}
      </p>

      {!pending && (
        <div className={`rounded-md px-3 py-2 text-sm ${r.status === "APPROVED" ? "bg-success/5" : "bg-muted/40"}`}>
          {r.status === "CANCELLED" ? (
            <span className="text-muted-foreground">Cancelada por el solicitante · {formatDateTime(r.reviewedAt)}</span>
          ) : (
            <>
              <span className="text-muted-foreground">
                {r.status === "APPROVED" ? "Aprobada" : r.status === "REJECTED" ? "Rechazada" : "Procesada"} por{" "}
                <b className="text-foreground">{r.reviewedBy?.name || "—"}</b> · {formatDateTime(r.reviewedAt)}
              </span>
              {r.reviewNotes && <p className="mt-1">Nota: {r.reviewNotes}</p>}
            </>
          )}
        </div>
      )}

      {pending && (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {own ? (
            <>
              {actions.isApprover && (
                <span className="mr-auto flex items-center gap-1 text-xs text-muted-foreground">
                  <Info className="w-3.5 h-3.5" /> Debe aprobarla otro administrador
                </span>
              )}
              <Button variant="outline" size="sm" onClick={() => actions.onCancel(r)}>
                <Ban className="w-4 h-4 mr-1.5" /> Cancelar solicitud
              </Button>
            </>
          ) : actions.isApprover ? (
            <>
              <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" onClick={() => actions.onReject(r)}>
                <XCircle className="w-4 h-4 mr-1.5" /> Rechazar
              </Button>
              <Button size="sm" onClick={() => actions.onApprove(r)}>
                <CheckCircle2 className="w-4 h-4 mr-1.5" /> Aprobar
              </Button>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

// ============================================================ Listas

function ApprovalList({ params, actions, emptyText }: {
  params: { status?: string; type?: string; mine?: boolean };
  actions: CardActions;
  emptyText: string;
}) {
  const [page, setPage] = useState(1);
  const key = JSON.stringify(params);
  useEffect(() => { setPage(1); }, [key]);
  const q = useApprovals({ ...params, page });

  if (q.isLoading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="bg-card rounded-xl border p-4 space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ))}
      </div>
    );
  }
  if (q.isError) {
    return (
      <div className="bg-card rounded-xl border p-8 text-center space-y-3">
        <AlertTriangle className="w-10 h-10 mx-auto text-destructive" />
        <p className="text-sm text-muted-foreground">{errMsg(q.error)}</p>
        <Button variant="outline" size="sm" onClick={() => q.refetch()}>Reintentar</Button>
      </div>
    );
  }
  const requests = q.data?.requests || [];
  if (!requests.length) {
    return (
      <div className="bg-card rounded-xl border p-10 text-center">
        <Inbox className="w-12 h-12 mx-auto text-muted-foreground mb-3" />
        <p className="text-muted-foreground">{emptyText}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {requests.map(r => <ApprovalCard key={r.id} r={r} actions={actions} />)}
      <Pager page={page} totalPages={q.data?.totalPages || 1} onChange={setPage} />
    </div>
  );
}

function HistoryTab({ actions }: { actions: CardActions }) {
  const [status, setStatus] = useState("ALL");
  const [type, setType] = useState("ALL");
  return (
    <div className="space-y-4">
      <div className="bg-card rounded-xl border border-border p-4 shadow-card flex flex-col sm:flex-row gap-3">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-full sm:w-[200px]"><SelectValue placeholder="Estado" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">Todos los estados</SelectItem>
            <SelectItem value="APPROVED">Aprobadas</SelectItem>
            <SelectItem value="REJECTED">Rechazadas</SelectItem>
            <SelectItem value="CANCELLED">Canceladas</SelectItem>
            <SelectItem value="FAILED">Fallidas</SelectItem>
          </SelectContent>
        </Select>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-full sm:w-[240px]"><SelectValue placeholder="Tipo" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">Todos los tipos</SelectItem>
            {(Object.keys(TYPE_LABEL) as ApprovalType[]).map(t => <SelectItem key={t} value={t}>{TYPE_LABEL[t]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <ApprovalList
        params={{ status: status === "ALL" ? undefined : status, type: type === "ALL" ? undefined : type }}
        actions={actions}
        emptyText="No hay solicitudes con estos filtros"
      />
    </div>
  );
}

// ============================================================ Diálogos de decisión

function ApproveDialog({ request, onOpenChange, onConfirm, loading }: {
  request: ApprovalRequest | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (notes: string) => void;
  loading: boolean;
}) {
  const [notes, setNotes] = useState("");
  useEffect(() => { if (!request) setNotes(""); }, [request]);
  return (
    <Dialog open={!!request} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-success" /> Aprobar solicitud #{request?.id}
          </DialogTitle>
          <DialogDescription>{request?.summary}</DialogDescription>
        </DialogHeader>
        {request && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">
            <AlertTriangle className="w-4 h-4 text-warning mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">Al aprobar:</p>
              <p>{consequenceOf(request)}</p>
            </div>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="approve-notes">Nota (opcional)</Label>
          <Textarea id="approve-notes" rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Ej.: verifiqué el comprobante en el extracto bancario" />
          <p className="text-xs text-muted-foreground">Su aprobación queda registrada con su nombre en la bitácora de auditoría.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>Volver</Button>
          <Button onClick={() => onConfirm(notes.trim())} disabled={loading}>
            {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Confirmar aprobación
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ request, onOpenChange, onConfirm, loading }: {
  request: ApprovalRequest | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  loading: boolean;
}) {
  return (
    <Dialog open={!!request} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Cancelar solicitud #{request?.id}</DialogTitle>
          <DialogDescription>
            La solicitud dejará de estar pendiente y no se ejecutará. Si la necesita después, deberá crearla de nuevo.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm font-medium">{request?.summary}</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>Volver</Button>
          <Button variant="destructive" onClick={onConfirm} disabled={loading}>
            {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Cancelar solicitud
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================ Pago histórico

function FeeAllocationTable({ fees, value, onChange, disabled }: {
  fees: Fee[];
  value: Record<number, number>;
  onChange: (v: Record<number, number>) => void;
  disabled?: boolean;
}) {
  return (
    <div className="rounded-lg border overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/50">
            <TableHead>Cuota</TableHead>
            <TableHead>Vence</TableHead>
            <TableHead className="text-right">Saldo</TableHead>
            <TableHead className="w-[170px] text-right">Abono</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {fees.map(f => {
            const bal = feeBalance(f);
            const st = FEE_STATUS[f.status];
            return (
              <TableRow key={f.id}>
                <TableCell>
                  <p className="text-sm font-medium">{feeLabel(f)}</p>
                  {st && <Badge variant="outline" className={`mt-0.5 text-[10px] ${st.className}`}>{st.label}</Badge>}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">{formatDate(f.dueDate)}</TableCell>
                <TableCell className="text-right font-mono text-sm">
                  <button
                    type="button"
                    className="hover:underline disabled:no-underline"
                    disabled={disabled}
                    title="Abonar el saldo completo"
                    onClick={() => onChange({ ...value, [f.id]: bal })}
                  >
                    {formatCOP(bal)}
                  </button>
                </TableCell>
                <TableCell>
                  <PesoInput value={value[f.id] || 0} max={bal} disabled={disabled} onChange={v => onChange({ ...value, [f.id]: v })} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function useReferenceDuplicate(method: string, reference: string) {
  const ref = useDebounced(reference.trim());
  const q = useQuery({
    queryKey: ["payments", "check-ref", method, ref],
    queryFn: () => checkReference(method, ref),
    enabled: method !== "CASH" && ref.length >= 4,
    staleTime: 30_000,
  });
  return q.data?.duplicate ?? null;
}

function HistoricalPaymentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { toast } = useToast();
  const create = useCreateApproval();
  const [student, setStudent] = useState<Student | null>(null);
  const [alloc, setAlloc] = useState<Record<number, number>>({});
  const [credit, setCredit] = useState(0);
  const [method, setMethod] = useState<string>("CASH");
  const [bank, setBank] = useState("");
  const [reference, setReference] = useState("");
  const [paidAt, setPaidAt] = useState("");
  const [receivedByName, setReceivedByName] = useState("");
  const [payerName, setPayerName] = useState("");
  const [payerDocument, setPayerDocument] = useState("");
  const [notes, setNotes] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reason, setReason] = useState("");

  const feesQ = useStudentFees(student?.id ?? null, "UNPAID");
  const fees = useMemo(
    () => [...(feesQ.data?.fees || [])].filter(f => feeBalance(f) > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [feesQ.data],
  );
  const duplicate = useReferenceDuplicate(method, reference);

  useEffect(() => {
    if (!open) {
      setStudent(null); setAlloc({}); setCredit(0); setMethod("CASH"); setBank(""); setReference(""); setPaidAt("");
      setReceivedByName(""); setPayerName(""); setPayerDocument(""); setNotes(""); setAttachments([]); setReason("");
    }
  }, [open]);
  const studentId = student?.id;
  useEffect(() => { setAlloc({}); setCredit(0); }, [studentId]);

  const today = todayStr();
  const allocTotal = fees.reduce((s, f) => s + (alloc[f.id] || 0), 0);
  const total = allocTotal + credit;
  const errors: string[] = [];
  if (!student) errors.push("Seleccione el estudiante");
  if (total <= 0) errors.push("Indique cuánto se abona");
  if (!paidAt) errors.push("Indique la fecha en que se pagó");
  else if (paidAt > today) errors.push("La fecha del pago no puede ser futura");
  if (method !== "CASH" && !reference.trim()) errors.push("La referencia es obligatoria para pagos que no son en efectivo");
  if (reason.trim().length < 10) errors.push("Explique el motivo (mínimo 10 caracteres)");
  const valid = errors.length === 0;

  const submit = () => {
    if (!student || !valid) return;
    const payload: HistoricalPayload = {
      studentId: student.id,
      allocations: fees.filter(f => (alloc[f.id] || 0) > 0).map(f => ({ feeId: f.id, amount: alloc[f.id] })),
      creditAmount: credit || undefined,
      method,
      bank: method !== "CASH" && bank ? bank : null,
      reference: reference.trim() || null,
      payerName: payerName.trim() || null,
      payerDocument: payerDocument.trim() || null,
      paidAt: dateToIso(paidAt),
      receivedByName: receivedByName.trim() || null,
      notes: notes.trim() || null,
    };
    create.mutate(
      { type: "HISTORICAL_PAYMENT", payload, reason: reason.trim(), attachmentIds: attachments.map(a => a.id) },
      {
        onSuccess: req => {
          toast({
            title: `Solicitud #${req.id} enviada`,
            description: "El pago se registrará y se emitirá el recibo cuando otro administrador apruebe la solicitud.",
          });
          onOpenChange(false);
        },
        onError: e => toast({ title: "No se pudo crear la solicitud", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  const busy = create.isPending;

  return (
    <Dialog open={open} onOpenChange={o => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[760px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><History className="w-5 h-5 text-primary" /> Registrar pago histórico</DialogTitle>
          <DialogDescription>
            Para pagos que <b>sí ocurrieron pero nunca se registraron</b> en el sistema (por ejemplo, dinero recibido en papel o
            consignaciones sin recibo). No mueve la caja de hoy. <b>Otro administrador debe aprobarlo</b> antes de que el pago exista
            y se emita el recibo.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <section className="space-y-2">
            <Label>Estudiante *</Label>
            <StudentPicker value={student} onChange={setStudent} autoFocus />
          </section>

          {student && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Cuotas pendientes — ¿a qué se abona?</Label>
                {fees.length > 0 && (
                  <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setAlloc({})}>Limpiar</Button>
                )}
              </div>
              {feesQ.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : feesQ.isError ? (
                <p className="text-sm text-destructive">{errMsg(feesQ.error)}</p>
              ) : fees.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                  El estudiante no tiene cuotas pendientes. Si el dinero se recibió, regístrelo como saldo a favor.
                </p>
              ) : (
                <FeeAllocationTable fees={fees} value={alloc} onChange={setAlloc} disabled={busy} />
              )}
              <div className="grid sm:grid-cols-2 gap-3 items-end">
                <div className="space-y-1">
                  <Label htmlFor="hp-credit">Saldo a favor (opcional)</Label>
                  <PesoInput id="hp-credit" value={credit} onChange={setCredit} disabled={busy} />
                </div>
                <div className="rounded-lg bg-muted/40 px-3 py-2 text-right">
                  <p className="text-xs text-muted-foreground">Total del pago</p>
                  <p className="text-xl font-bold font-mono">{formatCOP(total)}</p>
                </div>
              </div>
            </section>
          )}

          <section className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Medio de pago *</Label>
              <Select value={method} onValueChange={setMethod} disabled={busy}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAY_METHODS.map(m => <SelectItem key={m} value={m}>{METHOD_LABEL[m]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="hp-date">Fecha en que se pagó *</Label>
              <Input id="hp-date" type="date" max={today} value={paidAt} onChange={e => setPaidAt(e.target.value)} disabled={busy} />
            </div>
            {method !== "CASH" && (
              <>
                <div className="space-y-1">
                  <Label>Banco / billetera</Label>
                  <Select value={bank} onValueChange={setBank} disabled={busy}>
                    <SelectTrigger><SelectValue placeholder="Seleccione" /></SelectTrigger>
                    <SelectContent>{BANKS.map(b => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="hp-ref">Referencia / nº de comprobante *</Label>
                  <Input id="hp-ref" value={reference} onChange={e => setReference(e.target.value)} disabled={busy} className="font-mono" />
                  {duplicate && (
                    <p className="text-xs text-destructive flex items-start gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      Esta referencia ya existe en el recibo {duplicate.receipt?.receiptNumber || `#${duplicate.id}`} ({formatCOP(duplicate.amount)}, {formatDate(duplicate.paidAt)}).
                    </p>
                  )}
                </div>
              </>
            )}
          </section>

          <section className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="hp-recv">¿Quién recibió el dinero originalmente?</Label>
              <Input id="hp-recv" value={receivedByName} onChange={e => setReceivedByName(e.target.value)} disabled={busy} placeholder="Nombre completo de la persona que recibió el pago" />
              <p className="text-xs text-muted-foreground">Dato clave para la auditoría: permite detectar si una misma persona recibió dinero que nunca registró.</p>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="hp-payer">Quién pagó</Label>
                <Input id="hp-payer" value={payerName} onChange={e => setPayerName(e.target.value)} disabled={busy} placeholder="Acudiente o estudiante" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="hp-payer-doc">Documento de quien pagó</Label>
                <Input id="hp-payer-doc" value={payerDocument} onChange={e => setPayerDocument(e.target.value)} disabled={busy} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="hp-notes">Notas</Label>
              <Textarea id="hp-notes" rows={2} value={notes} onChange={e => setNotes(e.target.value)} disabled={busy} placeholder="Ej.: recibo de talonario nº 0452" />
            </div>
          </section>

          <section className="space-y-2">
            <Label>Soportes</Label>
            <AttachmentPicker entityType="APPROVAL" value={attachments} onChange={setAttachments} disabled={busy} label="Adjuntar foto del recibo o comprobante" />
            {attachments.length === 0 && (
              <p className="text-xs text-warning flex items-start gap-1">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                Muy recomendado: adjunte la foto del recibo en papel o del comprobante bancario. Sin soporte es más difícil que se apruebe.
              </p>
            )}
          </section>

          <section className="space-y-1">
            <Label htmlFor="hp-reason">Motivo de la solicitud *</Label>
            <Textarea
              id="hp-reason"
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              disabled={busy}
              placeholder="Explique por qué este pago no quedó registrado y cómo se verificó"
            />
          </section>

          {!valid && (student || reason || paidAt) && (
            <ul className="text-xs text-destructive list-disc pl-5 space-y-0.5">
              {errors.map(e => <li key={e}>{e}</li>)}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
          <Button onClick={submit} disabled={!valid || busy}>
            {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Enviar a aprobación
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================ Página

export default function Aprobaciones() {
  const { user } = useAuth();
  const { toast } = useToast();
  const role = user?.role;
  const isApprover = can(role, "FIN_APPROVE");
  const canManage = can(role, "FIN_MANAGE");

  const [tab, setTab] = useState("pending");
  const [approveTarget, setApproveTarget] = useState<ApprovalRequest | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ApprovalRequest | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ApprovalRequest | null>(null);
  const [historicalOpen, setHistoricalOpen] = useState(false);

  const pendingQ = useApprovals({ status: "PENDING" });
  const approve = useApprove();
  const reject = useReject();
  const cancel = useCancelApproval();

  const actions: CardActions = {
    userId: user?.id,
    isApprover,
    onApprove: setApproveTarget,
    onReject: setRejectTarget,
    onCancel: setCancelTarget,
  };

  const doApprove = (notes: string) => {
    if (!approveTarget) return;
    approve.mutate(
      { id: approveTarget.id, notes: notes || undefined },
      {
        onSuccess: () => {
          toast({ title: `Solicitud #${approveTarget.id} aprobada`, description: "El cambio ya quedó aplicado y registrado en la bitácora." });
          setApproveTarget(null);
        },
        onError: e => toast({ title: "No se pudo aprobar", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  const doReject = (notes: string) => {
    if (!rejectTarget) return;
    reject.mutate(
      { id: rejectTarget.id, notes },
      {
        onSuccess: () => {
          toast({ title: `Solicitud #${rejectTarget.id} rechazada` });
          setRejectTarget(null);
        },
        onError: e => toast({ title: "No se pudo rechazar", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  const doCancel = () => {
    if (!cancelTarget) return;
    cancel.mutate(cancelTarget.id, {
      onSuccess: () => {
        toast({ title: `Solicitud #${cancelTarget.id} cancelada` });
        setCancelTarget(null);
      },
      onError: e => toast({ title: "No se pudo cancelar", description: errMsg(e), variant: "destructive" }),
    });
  };

  const pendingTotal = pendingQ.data?.total ?? 0;

  return (
    <MainLayout>
      <div className="space-y-6 animate-fade-in">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-heading font-bold text-foreground">Aprobaciones</h1>
            <p className="text-muted-foreground mt-1">
              Anulaciones, descuentos, cambios de cuotas y pagos históricos requieren la aprobación de un segundo administrador.
            </p>
          </div>
          {canManage && (
            <Button onClick={() => setHistoricalOpen(true)}>
              <Plus className="w-4 h-4 mr-2" /> Registrar pago histórico
            </Button>
          )}
        </div>

        <div className="flex items-start gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
          <ShieldAlert className="w-5 h-5 text-primary mt-0.5 shrink-0" />
          <p>
            {isApprover
              ? "Revise el motivo y los soportes antes de aprobar. Nadie puede aprobar su propia solicitud: todo queda registrado con su nombre en la bitácora."
              : "Sus solicitudes se ejecutan solo cuando un administrador las aprueba. Aquí puede seguir su estado o cancelarlas mientras estén pendientes."}
          </p>
        </div>

        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          <TabsList className="bg-muted/50">
            <TabsTrigger value="pending" className="gap-2">
              <Clock className="w-4 h-4" /> Pendientes
              {pendingTotal > 0 && <Badge className="h-5 px-1.5 bg-warning text-warning-foreground hover:bg-warning">{pendingTotal}</Badge>}
            </TabsTrigger>
            <TabsTrigger value="mine">Mis solicitudes</TabsTrigger>
            <TabsTrigger value="history" className="gap-2"><History className="w-4 h-4" /> Historial</TabsTrigger>
          </TabsList>

          <TabsContent value="pending">
            <ApprovalList
              params={{ status: "PENDING" }}
              actions={actions}
              emptyText={isApprover ? "No hay solicitudes pendientes por revisar" : "No tiene solicitudes pendientes"}
            />
          </TabsContent>
          <TabsContent value="mine">
            <ApprovalList params={{ mine: true }} actions={actions} emptyText="Aún no ha hecho solicitudes" />
          </TabsContent>
          <TabsContent value="history">
            <HistoryTab actions={actions} />
          </TabsContent>
        </Tabs>
      </div>

      <ApproveDialog
        request={approveTarget}
        onOpenChange={o => { if (!o && !approve.isPending) setApproveTarget(null); }}
        onConfirm={doApprove}
        loading={approve.isPending}
      />
      <ReasonDialog
        open={!!rejectTarget}
        onOpenChange={o => { if (!o && !reject.isPending) setRejectTarget(null); }}
        title={`Rechazar solicitud #${rejectTarget?.id ?? ""}`}
        description={rejectTarget?.summary}
        hint="El solicitante verá este motivo. Queda registrado en la bitácora de auditoría."
        confirmLabel="Rechazar solicitud"
        minLength={5}
        destructive
        loading={reject.isPending}
        onConfirm={doReject}
      />
      <CancelDialog
        request={cancelTarget}
        onOpenChange={o => { if (!o && !cancel.isPending) setCancelTarget(null); }}
        onConfirm={doCancel}
        loading={cancel.isPending}
      />
      {canManage && <HistoricalPaymentDialog open={historicalOpen} onOpenChange={setHistoricalOpen} />}
    </MainLayout>
  );
}
