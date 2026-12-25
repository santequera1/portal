import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { MainLayout } from "@/components/layout/MainLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, FileText, HandCoins, Inbox, Info, Loader2,
  MessageSquarePlus, Paperclip, Plus, Search, ShieldAlert, UserX, XCircle,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/services/api";
import {
  checkReference, openAttachment, useAddClaimNote, useClaim, useClaims, useCreateClaim, useRejectClaim, useStatement,
  useValidateClaim,
} from "@/hooks/useFinanceOps";
import {
  APPROVAL_STATUS, BANKS, CLAIM_STATUS, FEE_STATUS, METHOD_LABEL, can, formatCOP, formatDate, formatDateTime, methodLabel,
  studentFullName,
} from "@/lib/finance";
import { StudentPicker } from "@/components/finance/StudentPicker";
import { AttachmentPicker } from "@/components/finance/AttachmentPicker";
import { ReasonDialog } from "@/components/finance/ReasonDialog";
import type { Attachment, Fee, PaymentClaim, Student } from "@/types";

// ============================================================ Utilidades

interface ClaimStudent {
  id: number;
  name: string;
  lastName?: string | null;
  admissionNo?: string;
  numeroIdentificacion?: string | null;
  class?: { name?: string } | null;
  organization?: { name?: string } | null;
}

const PAY_METHODS = ["CASH", "TRANSFER", "CARD", "CHECK"] as const;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Ocurrió un error inesperado");

const pad = (n: number) => String(n).padStart(2, "0");
const toDateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => toDateInput(new Date());
/** "2026-12-01" → ISO al mediodía local (evita que la fecha cambie por zona horaria) */
const dateToIso = (d: string) => new Date(`${d}T12:00:00`).toISOString();

const studentOf = (c: PaymentClaim) => c.student as ClaimStudent | undefined;
const isResolved = (c: PaymentClaim) => c.status === "VALIDATED" || c.status === "REJECTED";

const feeBalance = (f: Fee) =>
  f.balance ?? Math.max(0, (f.netAmount ?? f.amount - (f.discount || 0)) - (f.totalPaid || 0));

const feeLabel = (f: Fee) =>
  `${f.description || f.feeType?.name || "Cuota"}${f.installmentNumber && !(f.description || "").includes("/") ? ` #${f.installmentNumber}` : ""}`;

/** Reparte un monto sobre las cuotas, de la más antigua a la más reciente. Lo que sobra queda como saldo a favor. */
function distribute(fees: Fee[], amount: number) {
  const allocations: Record<number, number> = {};
  let left = Math.max(0, Math.round(amount));
  for (const f of fees) {
    if (left <= 0) break;
    const take = Math.min(left, feeBalance(f));
    if (take > 0) {
      allocations[f.id] = take;
      left -= take;
    }
  }
  return { allocations, remainder: left };
}

function useDebounced<T>(value: T, ms = 400) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function useUnpaidFees(studentId: number | null) {
  const q = useQuery({
    queryKey: ["fees", "claims-page", "unpaid", studentId],
    queryFn: () => api.get<{ fees: Fee[] }>(`/fees?studentId=${studentId}&status=UNPAID&limit=200`),
    enabled: !!studentId,
  });
  const fees = useMemo(
    () => [...(q.data?.fees || [])].filter(f => feeBalance(f) > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [q.data],
  );
  return { ...q, fees };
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

// ============================================================ Componentes pequeños

function ClaimStatusBadge({ status }: { status: string }) {
  const cfg = CLAIM_STATUS[status] || { label: status, className: "" };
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
    <div className="flex items-center justify-end gap-2 p-3 border-t">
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

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-sm">{children || "—"}</div>
    </div>
  );
}

function Section({ title, icon, children, action }: { title: string; icon?: React.ReactNode; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold flex items-center gap-2">{icon}{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function MethodSelect({ value, onChange, disabled, allowUnknown }: {
  value: string; onChange: (v: string) => void; disabled?: boolean; allowUnknown?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger><SelectValue placeholder="Seleccione" /></SelectTrigger>
      <SelectContent>
        {allowUnknown && <SelectItem value="NONE">No sabe / no indica</SelectItem>}
        {PAY_METHODS.map(m => <SelectItem key={m} value={m}>{METHOD_LABEL[m]}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// ============================================================ Panel antifraude

type Receiver = { name: string; count: number; amount: number; validated: number };

function FlaggedPeoplePanel({ receivers, loading, onPick }: { receivers: Receiver[]; loading: boolean; onPick: (name: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  const sorted = useMemo(() => [...receivers].sort((a, b) => b.amount - a.amount), [receivers]);
  const visible = showAll ? sorted : sorted.slice(0, 6);
  const repeated = sorted.filter(r => r.count >= 2).length;

  return (
    <div className="bg-card rounded-xl border border-border shadow-card p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold flex items-center gap-2"><UserX className="w-5 h-5 text-destructive" /> Personas señaladas</h2>
          <p className="text-xs text-muted-foreground">
            A quién dicen los acudientes que le entregaron el dinero. Si un mismo nombre se repite en varios reclamos, revise con prioridad.
          </p>
        </div>
        {repeated > 0 && (
          <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20">
            {repeated} {repeated === 1 ? "persona aparece" : "personas aparecen"} en 2 o más reclamos
          </Badge>
        )}
      </div>
      {loading ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-16" />)}
        </div>
      ) : sorted.length === 0 ? (
        <p className="text-sm text-muted-foreground py-2">Aún no hay reclamos que indiquen a quién se entregó el dinero.</p>
      ) : (
        <>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {visible.map(r => {
              const flagged = r.count >= 2;
              return (
                <button
                  key={r.name}
                  type="button"
                  onClick={() => onPick(r.name)}
                  title="Ver los reclamos de esta persona"
                  className={`text-left rounded-lg border p-3 transition-colors hover:bg-muted/50 ${flagged ? "border-destructive/40 bg-destructive/5" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className={`font-medium truncate ${flagged ? "text-destructive" : ""}`}>{r.name}</p>
                    {flagged && <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />}
                  </div>
                  <p className="text-lg font-bold font-mono">{formatCOP(r.amount)}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.count} reclamo{r.count === 1 ? "" : "s"} · {r.validated} validado{r.validated === 1 ? "" : "s"}
                  </p>
                </button>
              );
            })}
          </div>
          {sorted.length > 6 && (
            <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setShowAll(v => !v)}>
              {showAll ? "Ver menos" : `Ver las ${sorted.length} personas`}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

// ============================================================ Radicar reclamo

function CreateClaimDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (c: PaymentClaim) => void }) {
  const { toast } = useToast();
  const create = useCreateClaim();
  const [student, setStudent] = useState<Student | null>(null);
  const [claimantName, setClaimantName] = useState("");
  const [claimantPhone, setClaimantPhone] = useState("");
  const [claimantDocument, setClaimantDocument] = useState("");
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState("");
  const [method, setMethod] = useState("NONE");
  const [reference, setReference] = useState("");
  const [receiptInfo, setReceiptInfo] = useState("");
  const [receivedByName, setReceivedByName] = useState("");
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const busy = create.isPending;
  const today = todayStr();

  const errors: string[] = [];
  if (!student) errors.push("Seleccione el estudiante");
  if (!claimantName.trim()) errors.push("Escriba el nombre de quien reclama");
  if (amount <= 0) errors.push("Indique el monto que dice haber pagado");
  if (date && date > today) errors.push("La fecha del pago no puede ser futura");
  if (description.trim().length < 10) errors.push("Describa lo que cuenta el acudiente (mínimo 10 caracteres)");
  const valid = errors.length === 0;
  const touched = !!(student || claimantName || amount || description);

  const submit = () => {
    if (!student || !valid) return;
    create.mutate(
      {
        studentId: student.id,
        claimantName: claimantName.trim(),
        claimantPhone: claimantPhone.trim() || undefined,
        claimantDocument: claimantDocument.trim() || undefined,
        claimedAmount: amount,
        claimedDate: date ? dateToIso(date) : undefined,
        claimedMethod: method === "NONE" ? undefined : method,
        claimedReference: reference.trim() || undefined,
        claimedReceiptInfo: receiptInfo.trim() || undefined,
        receivedByName: receivedByName.trim() || undefined,
        description: description.trim(),
        attachmentIds: attachments.map(a => a.id),
      },
      {
        onSuccess: c => {
          toast({ title: `Reclamo ${c.claimNumber} radicado`, description: "Quedó registrado para revisión. Entregue el número al acudiente." });
          onCreated(c);
        },
        onError: e => toast({ title: "No se pudo radicar el reclamo", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  return (
    <Dialog open onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-[720px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><HandCoins className="w-5 h-5 text-primary" /> Radicar reclamo de pago</DialogTitle>
          <DialogDescription>
            Use esto cuando un acudiente dice que pagó y el pago no aparece en el sistema. Radicar el reclamo <b>no registra ningún
            pago</b>: queda en revisión y, si se comprueba, un administrador lo aprueba.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
          <Info className="w-4 h-4 text-primary mt-0.5 shrink-0" />
          <div className="space-y-1">
            <p className="font-medium">Antes de continuar, pídale al acudiente:</p>
            <ul className="list-disc pl-5 space-y-0.5">
              <li>El <b>recibo en papel</b> (talonario) o la <b>foto del comprobante</b> de la transferencia — tómele una foto y adjúntela.</li>
              <li>El <b>nombre de la persona a quien le entregó el dinero</b> y la fecha aproximada.</li>
            </ul>
          </div>
        </div>

        <div className="space-y-5">
          <section className="space-y-2">
            <Label>Estudiante *</Label>
            <StudentPicker value={student} onChange={setStudent} autoFocus />
          </section>

          <section className="grid sm:grid-cols-3 gap-3">
            <div className="space-y-1 sm:col-span-3">
              <Label htmlFor="cl-name">Quién reclama *</Label>
              <Input id="cl-name" value={claimantName} onChange={e => setClaimantName(e.target.value)} disabled={busy} placeholder="Nombre del acudiente" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cl-doc">Documento</Label>
              <Input id="cl-doc" value={claimantDocument} onChange={e => setClaimantDocument(e.target.value)} disabled={busy} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cl-phone">Teléfono</Label>
              <Input id="cl-phone" value={claimantPhone} onChange={e => setClaimantPhone(e.target.value)} disabled={busy} inputMode="tel" />
            </div>
          </section>

          <section className="grid sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label htmlFor="cl-amount">Monto que dice haber pagado *</Label>
              <PesoInput id="cl-amount" value={amount} onChange={setAmount} disabled={busy} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cl-date">Fecha del pago</Label>
              <Input id="cl-date" type="date" max={today} value={date} onChange={e => setDate(e.target.value)} disabled={busy} />
            </div>
            <div className="space-y-1">
              <Label>Cómo pagó</Label>
              <MethodSelect value={method} onChange={setMethod} disabled={busy} allowUnknown />
            </div>
            {method !== "NONE" && method !== "CASH" && (
              <div className="space-y-1 sm:col-span-3">
                <Label htmlFor="cl-ref">Referencia / nº de comprobante</Label>
                <Input id="cl-ref" value={reference} onChange={e => setReference(e.target.value)} disabled={busy} className="font-mono" />
              </div>
            )}
          </section>

          <section className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="cl-recv">¿A quién le entregó el dinero?</Label>
              <Input id="cl-recv" value={receivedByName} onChange={e => setReceivedByName(e.target.value)} disabled={busy} placeholder="Nombre completo de quien recibió" />
              <p className="text-xs text-muted-foreground">Escríbalo siempre igual (nombre y apellido): así se detectan nombres repetidos.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="cl-receipt">Recibo en papel / talonario nº</Label>
              <Input id="cl-receipt" value={receiptInfo} onChange={e => setReceiptInfo(e.target.value)} disabled={busy} placeholder="Ej.: talonario azul, recibo nº 0452" />
            </div>
          </section>

          <section className="space-y-1">
            <Label htmlFor="cl-desc">Qué cuenta el acudiente *</Label>
            <Textarea
              id="cl-desc"
              rows={3}
              value={description}
              onChange={e => setDescription(e.target.value)}
              disabled={busy}
              placeholder="Ej.: pagó la mensualidad de marzo en efectivo en la secretaría; le dieron un recibo de talonario"
            />
          </section>

          <section className="space-y-2">
            <Label>Soportes</Label>
            <AttachmentPicker entityType="CLAIM" value={attachments} onChange={setAttachments} disabled={busy} label="Adjuntar foto del recibo o comprobante" />
            {attachments.length === 0 && (
              <p className="text-xs text-warning flex items-start gap-1">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                Sin soporte el reclamo es difícil de comprobar. Si el acudiente tiene el recibo o el comprobante, adjunte una foto.
              </p>
            )}
          </section>

          {!valid && touched && (
            <ul className="text-xs text-destructive list-disc pl-5 space-y-0.5">
              {errors.map(e => <li key={e}>{e}</li>)}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button onClick={submit} disabled={!valid || busy}>
            {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Radicar reclamo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================ Validar reclamo

function ValidateClaimDialog({ claim, onClose }: { claim: PaymentClaim; onClose: () => void }) {
  const { toast } = useToast();
  const validate = useValidateClaim();
  const feesQ = useUnpaidFees(claim.studentId);
  const fees = feesQ.fees;
  const [alloc, setAlloc] = useState<Record<number, number>>({});
  const [credit, setCredit] = useState(0);
  const [initialized, setInitialized] = useState(false);
  const [method, setMethod] = useState(claim.claimedMethod && claim.claimedMethod !== "BALANCE" ? claim.claimedMethod : "CASH");
  const [bank, setBank] = useState("");
  const [reference, setReference] = useState(claim.claimedReference || "");
  const [paidAt, setPaidAt] = useState(claim.claimedDate ? toDateInput(new Date(claim.claimedDate)) : "");
  const [reason, setReason] = useState("");
  const duplicate = useReferenceDuplicate(method, reference);
  const busy = validate.isPending;
  const today = todayStr();

  // Reparte el monto reclamado sobre las cuotas más antiguas (una sola vez, al cargar)
  useEffect(() => {
    if (initialized || !feesQ.isSuccess) return;
    const { allocations, remainder } = distribute(fees, claim.claimedAmount);
    setAlloc(allocations);
    setCredit(remainder);
    setInitialized(true);
  }, [initialized, feesQ.isSuccess, fees, claim.claimedAmount]);

  const allocTotal = fees.reduce((s, f) => s + (alloc[f.id] || 0), 0);
  const total = allocTotal + credit;
  const errors: string[] = [];
  if (total <= 0) errors.push("Indique cuánto se abona");
  if (!paidAt) errors.push("Indique la fecha del pago");
  else if (paidAt > today) errors.push("La fecha del pago no puede ser futura");
  if (method !== "CASH" && !reference.trim()) errors.push("La referencia es obligatoria para pagos que no son en efectivo");
  if (reason.trim().length < 10) errors.push("Explique cómo se comprobó el pago (mínimo 10 caracteres)");
  const valid = errors.length === 0;

  const submit = () => {
    if (!valid) return;
    validate.mutate(
      {
        id: claim.id,
        allocations: fees.filter(f => (alloc[f.id] || 0) > 0).map(f => ({ feeId: f.id, amount: alloc[f.id] })),
        creditAmount: credit || undefined,
        method,
        bank: method !== "CASH" && bank ? bank : undefined,
        reference: reference.trim() || undefined,
        paidAt: dateToIso(paidAt),
        reason: reason.trim(),
      },
      {
        onSuccess: res => {
          toast({
            title: `Enviado a aprobación (solicitud #${res.request.id})`,
            description: res.message || "El pago se registrará cuando un administrador apruebe la solicitud.",
          });
          onClose();
        },
        onError: e => toast({ title: "No se pudo validar el reclamo", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  return (
    <Dialog open onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-[760px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="w-5 h-5 text-success" /> Validar reclamo {claim.claimNumber}</DialogTitle>
          <DialogDescription>
            Si comprobó que el pago sí ocurrió, indique a qué cuotas se abona. Se creará una <b>solicitud de pago histórico</b>: el pago y su
            recibo solo existirán cuando <b>otro administrador la apruebe</b>.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="rounded-lg bg-muted/40 p-3 text-sm grid sm:grid-cols-3 gap-2">
            <Field label="Monto reclamado"><span className="font-mono font-semibold">{formatCOP(claim.claimedAmount)}</span></Field>
            <Field label="Fecha indicada">{claim.claimedDate ? formatDate(claim.claimedDate) : "No indicó"}</Field>
            <Field label="Entregado a">{claim.receivedByName}</Field>
          </div>

          <Section title="Distribución en cuotas pendientes (más antiguas primero)" action={
            fees.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => { const d = distribute(fees, claim.claimedAmount); setAlloc(d.allocations); setCredit(d.remainder); }}
              >
                Repartir de nuevo
              </Button>
            ) : undefined
          }>
            {feesQ.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : feesQ.isError ? (
              <p className="text-sm text-destructive">{errMsg(feesQ.error)}</p>
            ) : fees.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                El estudiante no tiene cuotas pendientes; el monto se registrará como saldo a favor.
              </p>
            ) : (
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
                          <TableCell className="text-right font-mono text-sm">{formatCOP(bal)}</TableCell>
                          <TableCell>
                            <PesoInput value={alloc[f.id] || 0} max={bal} disabled={busy} onChange={v => setAlloc({ ...alloc, [f.id]: v })} />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-3 items-end">
              <div className="space-y-1">
                <Label htmlFor="vc-credit">Saldo a favor</Label>
                <PesoInput id="vc-credit" value={credit} onChange={setCredit} disabled={busy} />
              </div>
              <div className="rounded-lg bg-muted/40 px-3 py-2 text-right">
                <p className="text-xs text-muted-foreground">Total a registrar</p>
                <p className="text-xl font-bold font-mono">{formatCOP(total)}</p>
              </div>
            </div>
            {total > 0 && total !== claim.claimedAmount && (
              <p className="text-xs text-warning flex items-start gap-1">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                El total ({formatCOP(total)}) es diferente al monto reclamado ({formatCOP(claim.claimedAmount)}). Explique la diferencia en el motivo.
              </p>
            )}
          </Section>

          <section className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Medio de pago *</Label>
              <MethodSelect value={method} onChange={setMethod} disabled={busy} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="vc-date">Fecha del pago *</Label>
              <Input id="vc-date" type="date" max={today} value={paidAt} onChange={e => setPaidAt(e.target.value)} disabled={busy} />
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
                  <Label htmlFor="vc-ref">Referencia *</Label>
                  <Input id="vc-ref" value={reference} onChange={e => setReference(e.target.value)} disabled={busy} className="font-mono" />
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

          <section className="space-y-1">
            <Label htmlFor="vc-reason">¿Cómo se comprobó el pago? *</Label>
            <Textarea
              id="vc-reason"
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              disabled={busy}
              placeholder="Ej.: el recibo de talonario nº 0452 es auténtico; la consignación aparece en el extracto de marzo"
            />
          </section>

          {!valid && (
            <ul className="text-xs text-destructive list-disc pl-5 space-y-0.5">
              {errors.map(e => <li key={e}>{e}</li>)}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button onClick={submit} disabled={!valid || busy || feesQ.isLoading}>
            {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Enviar a aprobación
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================ Detalle del reclamo

function StatementSummary({ studentId }: { studentId: number }) {
  const q = useStatement(studentId);
  if (q.isLoading) return <Skeleton className="h-20 w-full" />;
  if (q.isError || !q.data) return <p className="text-sm text-destructive">No se pudo cargar el estado de cuenta.</p>;
  const t = q.data.totals;
  const recent = [...(q.data.payments || [])]
    .filter(p => p.status === "ACTIVE")
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt))
    .slice(0, 5);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="rounded-lg bg-destructive/5 border border-destructive/20 p-2">
          <p className="text-xs text-muted-foreground">Deuda a la fecha</p>
          <p className="font-mono font-semibold text-destructive">{formatCOP(t.dueToDate)}</p>
        </div>
        <div className="rounded-lg bg-muted/40 p-2">
          <p className="text-xs text-muted-foreground">Saldo total</p>
          <p className="font-mono font-semibold">{formatCOP(t.balance)}</p>
        </div>
        <div className="rounded-lg bg-success/5 border border-success/20 p-2">
          <p className="text-xs text-muted-foreground">Pagado</p>
          <p className="font-mono font-semibold text-success">{formatCOP(t.paid)}</p>
        </div>
        <div className="rounded-lg bg-muted/40 p-2">
          <p className="text-xs text-muted-foreground">Saldo a favor</p>
          <p className="font-mono font-semibold">{formatCOP(t.credit)}</p>
        </div>
      </div>
      <div>
        <p className="text-xs font-medium text-muted-foreground mb-1">Últimos pagos registrados</p>
        {recent.length === 0 ? (
          <p className="text-xs text-muted-foreground">El estudiante no tiene pagos registrados.</p>
        ) : (
          <div className="rounded-lg border divide-y">
            {recent.map(p => (
              <div key={p.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                <span>{formatDate(p.paidAt)} · {methodLabel(p.method)}{p.receipt?.receiptNumber ? ` · ${p.receipt.receiptNumber}` : ""}</span>
                <span className="font-mono">{formatCOP(p.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function NotesSection({ claim, canManage }: { claim: PaymentClaim; canManage: boolean }) {
  const { toast } = useToast();
  const addNote = useAddClaimNote();
  const [text, setText] = useState("");
  const [startInvestigation, setStartInvestigation] = useState(claim.status === "OPEN");
  const notes = claim.notes || [];

  const submit = () => {
    addNote.mutate(
      { id: claim.id, text: text.trim(), startInvestigation: claim.status === "OPEN" ? startInvestigation : undefined },
      {
        onSuccess: () => { setText(""); toast({ title: "Nota agregada" }); },
        onError: e => toast({ title: "No se pudo agregar la nota", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  return (
    <Section title={`Seguimiento (${notes.length})`} icon={<MessageSquarePlus className="w-4 h-4 text-muted-foreground" />}>
      {notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin notas todavía.</p>
      ) : (
        <ol className="relative border-l border-border ml-2 space-y-3">
          {notes.map(n => (
            <li key={n.id} className="ml-4">
              <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border border-background bg-primary/60" />
              <p className="text-xs text-muted-foreground">{n.createdBy || "—"} · {formatDateTime(n.createdAt)}</p>
              <p className="text-sm whitespace-pre-wrap">{n.text}</p>
            </li>
          ))}
        </ol>
      )}
      {canManage && !isResolved(claim) && (
        <div className="space-y-2 rounded-lg border p-3">
          <Textarea
            rows={2}
            value={text}
            onChange={e => setText(e.target.value)}
            disabled={addNote.isPending}
            placeholder="Ej.: se llamó a la secretaria señalada; se revisó el extracto bancario de marzo…"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {claim.status === "OPEN" ? (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={startInvestigation} onCheckedChange={v => setStartInvestigation(v === true)} disabled={addNote.isPending} />
                Iniciar investigación
              </label>
            ) : <span />}
            <Button size="sm" onClick={submit} disabled={text.trim().length < 3 || addNote.isPending}>
              {addNote.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Agregar nota
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}

function LinkedRequest({ claim }: { claim: PaymentClaim }) {
  const r = claim.request;
  if (!r) return null;
  const st = APPROVAL_STATUS[r.status] || { label: r.status, className: "" };
  return (
    <div className="rounded-lg border p-3 space-y-1 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Solicitud de pago histórico #{r.id}</p>
        <Badge variant="outline" className={st.className}>{st.label}</Badge>
      </div>
      <p className="text-muted-foreground">{r.summary}</p>
      {r.status === "PENDING" && <p className="text-xs">Esperando que un administrador la apruebe. El pago aún no existe.</p>}
      {r.status === "REJECTED" && (
        <p className="text-xs text-destructive">
          Rechazada{r.reviewNotes ? `: ${r.reviewNotes}` : ""}. Puede corregir los datos y validar de nuevo, o rechazar el reclamo.
        </p>
      )}
      {r.status === "APPROVED" && <p className="text-xs text-success">Aprobada: el pago ya quedó registrado con su recibo.</p>}
      <Link to="/aprobaciones" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
        Ir a aprobaciones <ExternalLink className="w-3 h-3" />
      </Link>
    </div>
  );
}

function ClaimDetailSheet({ claimId, onClose, canManage }: { claimId: number | null; onClose: () => void; canManage: boolean }) {
  const { toast } = useToast();
  const q = useClaim(claimId);
  const reject = useRejectClaim();
  const [validateOpen, setValidateOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const claim = q.data;
  const student = claim ? studentOf(claim) : undefined;
  const requestPending = claim?.request?.status === "PENDING";

  const doReject = (resolution: string) => {
    if (!claim) return;
    reject.mutate(
      { id: claim.id, resolution },
      {
        onSuccess: () => { toast({ title: `Reclamo ${claim.claimNumber} rechazado` }); setRejectOpen(false); },
        onError: e => toast({ title: "No se pudo rechazar", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  return (
    <Sheet open={claimId !== null} onOpenChange={o => { if (!o) onClose(); }}>
      <SheetContent className="w-full sm:max-w-2xl overflow-y-auto">
        {!claim && <SheetTitle className="sr-only">Detalle del reclamo</SheetTitle>}
        {q.isLoading || (!claim && !q.isError) ? (
          <div className="space-y-4 pt-6">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : q.isError || !claim ? (
          <div className="pt-10 text-center space-y-3">
            <AlertTriangle className="w-10 h-10 mx-auto text-destructive" />
            <p className="text-sm text-muted-foreground">{errMsg(q.error)}</p>
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>Reintentar</Button>
          </div>
        ) : (
          <div className="space-y-6">
            <SheetHeader>
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="font-mono">{claim.claimNumber}</SheetTitle>
                <ClaimStatusBadge status={claim.status} />
              </div>
              <SheetDescription>Radicado el {formatDateTime(claim.createdAt)}</SheetDescription>
            </SheetHeader>

            {isResolved(claim) && claim.resolution && (
              <div className={`rounded-lg p-3 text-sm ${claim.status === "VALIDATED" ? "bg-success/5 border border-success/20" : "bg-destructive/5 border border-destructive/20"}`}>
                <p className="font-medium">{claim.status === "VALIDATED" ? "Validado" : "Rechazado"}{claim.resolvedAt ? ` · ${formatDateTime(claim.resolvedAt)}` : ""}</p>
                <p>{claim.resolution}</p>
              </div>
            )}

            <Section title="Lo que dice el acudiente">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <Field label="Reclamante">{claim.claimantName}</Field>
                <Field label="Documento">{claim.claimantDocument}</Field>
                <Field label="Teléfono">{claim.claimantPhone}</Field>
                <Field label="Monto reclamado"><span className="font-mono font-semibold">{formatCOP(claim.claimedAmount)}</span></Field>
                <Field label="Fecha del pago">{claim.claimedDate ? formatDate(claim.claimedDate) : null}</Field>
                <Field label="Medio">{claim.claimedMethod ? methodLabel(claim.claimedMethod) : null}</Field>
                <Field label="Referencia">{claim.claimedReference ? <span className="font-mono">{claim.claimedReference}</span> : null}</Field>
                <Field label="Recibo en papel" className="col-span-2">{claim.claimedReceiptInfo}</Field>
              </div>
              <div className={`flex items-start gap-2 rounded-md px-3 py-2 text-sm ${claim.receivedByName ? "border border-warning/30 bg-warning/5" : "bg-muted/40"}`}>
                <UserX className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                <span>Entregó el dinero a: <b>{claim.receivedByName || "No indicó"}</b></span>
              </div>
              <blockquote className="border-l-2 border-muted-foreground/30 pl-3 text-sm italic whitespace-pre-wrap">{claim.description}</blockquote>
            </Section>

            <Section title="Soportes" icon={<Paperclip className="w-4 h-4 text-muted-foreground" />}>
              {claim.attachments?.length ? (
                <div className="flex flex-wrap gap-2">
                  {claim.attachments.map(a => (
                    <Button
                      key={a.id}
                      variant="outline"
                      size="sm"
                      onClick={() => openAttachment(a.id).catch(e => toast({ title: "No se pudo abrir", description: errMsg(e), variant: "destructive" }))}
                    >
                      <FileText className="w-3.5 h-3.5 mr-1.5" />
                      <span className="max-w-[200px] truncate">{a.fileName}</span>
                    </Button>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No se adjuntaron soportes.</p>
              )}
            </Section>

            <Section
              title={`Estudiante: ${studentFullName(student) || `#${claim.studentId}`}`}
              action={
                <Link to={`/estudiantes/${claim.studentId}`} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                  Ver ficha <ExternalLink className="w-3 h-3" />
                </Link>
              }
            >
              {student && (
                <p className="text-xs text-muted-foreground -mt-2">
                  {student.admissionNo}{student.numeroIdentificacion ? ` · ${student.numeroIdentificacion}` : ""}
                  {student.class?.name ? ` · ${student.class.name}` : ""}{student.organization?.name ? ` · ${student.organization.name}` : ""}
                </p>
              )}
              <StatementSummary studentId={claim.studentId} />
            </Section>

            <LinkedRequest claim={claim} />

            <NotesSection key={claim.id} claim={claim} canManage={canManage} />

            {canManage && !isResolved(claim) && (
              <div className="sticky bottom-0 -mx-6 border-t bg-background px-6 py-3 space-y-2">
                {requestPending && (
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Info className="w-3.5 h-3.5" /> Ya hay una solicitud pendiente de aprobación para este reclamo.
                  </p>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setRejectOpen(true)} disabled={reject.isPending}>
                    <XCircle className="w-4 h-4 mr-1.5" /> Rechazar
                  </Button>
                  <Button onClick={() => setValidateOpen(true)} disabled={requestPending}>
                    <CheckCircle2 className="w-4 h-4 mr-1.5" /> Validar y registrar pago
                  </Button>
                </div>
              </div>
            )}

            {validateOpen && <ValidateClaimDialog claim={claim} onClose={() => setValidateOpen(false)} />}
            <ReasonDialog
              open={rejectOpen}
              onOpenChange={o => { if (!reject.isPending) setRejectOpen(o); }}
              title={`Rechazar reclamo ${claim.claimNumber}`}
              description="Escriba el motivo del rechazo: por qué no se pudo comprobar el pago. El acudiente puede pedir esta explicación."
              label="Motivo del rechazo"
              hint="Queda registrado en la bitácora de auditoría."
              confirmLabel="Rechazar reclamo"
              minLength={10}
              destructive
              loading={reject.isPending}
              onConfirm={doReject}
            />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ============================================================ Página

export default function Reclamos() {
  const { user } = useAuth();
  const role = user?.role;
  const canCollect = can(role, "FIN_COLLECT");
  const canManage = can(role, "FIN_MANAGE");

  const [status, setStatus] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const debouncedSearch = useDebounced(search.trim());

  useEffect(() => { setPage(1); }, [status, debouncedSearch]);

  const q = useClaims({ status: status === "ALL" ? undefined : status, search: debouncedSearch || undefined, page });
  const claims = q.data?.claims || [];
  const receivers = q.data?.byReceiver;
  const flaggedNames = useMemo(
    () => new Set((receivers || []).filter(r => r.count >= 2).map(r => r.name.trim().toUpperCase())),
    [receivers],
  );

  if (!canCollect) {
    return (
      <MainLayout>
        <div className="bg-card rounded-xl border p-10 text-center">
          <ShieldAlert className="w-12 h-12 mx-auto text-muted-foreground mb-3" />
          <p className="text-muted-foreground">No tiene permisos para ver los reclamos de pago.</p>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="space-y-6 animate-fade-in">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-heading font-bold text-foreground">Reclamos de pago</h1>
            <p className="text-muted-foreground mt-1">
              Un acudiente dice que pagó y no aparece en el sistema. Radique el reclamo con sus soportes para investigarlo.
            </p>
          </div>
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="w-4 h-4 mr-2" /> Radicar reclamo
          </Button>
        </div>

        <FlaggedPeoplePanel receivers={receivers || []} loading={q.isLoading} onPick={name => { setSearch(name); setStatus("ALL"); }} />

        <div className="bg-card rounded-xl border border-border p-4 shadow-card flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground w-4 h-4" />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Buscar por nº, estudiante, reclamante o persona señalada…"
              className="pl-9"
            />
          </div>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-full sm:w-[200px]"><SelectValue placeholder="Estado" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todos los estados</SelectItem>
              {Object.entries(CLAIM_STATUS).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="bg-card rounded-xl border border-border shadow-card overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead className="font-semibold">Nº reclamo</TableHead>
                <TableHead className="font-semibold">Fecha</TableHead>
                <TableHead className="font-semibold">Estudiante</TableHead>
                <TableHead className="font-semibold">Reclamante</TableHead>
                <TableHead className="font-semibold text-right">Monto</TableHead>
                <TableHead className="font-semibold">Entregado a</TableHead>
                <TableHead className="font-semibold text-center">Estado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 7 }).map((_, j) => <TableCell key={j}><Skeleton className="h-5 w-full" /></TableCell>)}
                  </TableRow>
                ))
              ) : q.isError ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-10 space-y-3">
                    <AlertTriangle className="w-10 h-10 mx-auto text-destructive" />
                    <p className="text-sm text-muted-foreground">{errMsg(q.error)}</p>
                    <Button variant="outline" size="sm" onClick={() => q.refetch()}>Reintentar</Button>
                  </TableCell>
                </TableRow>
              ) : claims.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-12">
                    <Inbox className="w-12 h-12 mx-auto text-muted-foreground mb-3" />
                    <p className="text-muted-foreground">
                      {debouncedSearch || status !== "ALL" ? "No hay reclamos con estos filtros" : "No se han radicado reclamos de pago"}
                    </p>
                  </TableCell>
                </TableRow>
              ) : (
                claims.map((c, i) => {
                  const st = studentOf(c);
                  const flagged = !!c.receivedByName && flaggedNames.has(c.receivedByName.trim().toUpperCase());
                  return (
                    <TableRow
                      key={c.id}
                      className={`table-row-hover cursor-pointer ${i % 2 ? "bg-muted/30" : ""}`}
                      onClick={() => setSelectedId(c.id)}
                    >
                      <TableCell className="font-mono text-sm text-primary">{c.claimNumber}</TableCell>
                      <TableCell className="text-sm text-muted-foreground whitespace-nowrap">{formatDate(c.createdAt)}</TableCell>
                      <TableCell>
                        <p className="font-medium text-sm">{studentFullName(st) || `#${c.studentId}`}</p>
                        {st?.class?.name && <p className="text-xs text-muted-foreground">{st.class.name}</p>}
                      </TableCell>
                      <TableCell className="text-sm">{c.claimantName}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{formatCOP(c.claimedAmount)}</TableCell>
                      <TableCell className={`text-sm ${flagged ? "text-destructive font-medium" : ""}`}>
                        <span className="inline-flex items-center gap-1">
                          {flagged && <AlertTriangle className="w-3.5 h-3.5" />}
                          {c.receivedByName || <span className="text-muted-foreground">—</span>}
                        </span>
                      </TableCell>
                      <TableCell className="text-center"><ClaimStatusBadge status={c.status} /></TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          <Pager page={page} totalPages={q.data?.totalPages || 1} onChange={setPage} />
        </div>
      </div>

      {createOpen && (
        <CreateClaimDialog
          onClose={() => setCreateOpen(false)}
          onCreated={c => { setCreateOpen(false); setSelectedId(c.id); }}
        />
      )}
      <ClaimDetailSheet claimId={selectedId} onClose={() => setSelectedId(null)} canManage={canManage} />
    </MainLayout>
  );
}
