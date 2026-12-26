import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { MainLayout } from "@/components/layout/MainLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ReasonDialog } from "@/components/finance/ReasonDialog";
import { MatricularDialog, type MatricularPreset } from "@/components/enrollment/MatricularDialog";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganization } from "@/contexts/OrganizationContext";
import { useToast } from "@/hooks/use-toast";
import {
  useApplication, useApplicationAction, useApplications, useNewLegalVersion, useRegistrationConfig, useReviewDocument, useSaveRequirement,
  useSetRegistrationOpen, type ApplicationDetail, type RegistrationConfigOrg, type StudentDocumentRow,
} from "@/hooks/useApplications";
import { APPLICATION_STATUS, DOC_STATUS, DOC_TYPE_LABEL, RELATIONSHIP_LABEL, openStudentDocument, staffUploadDocument, type ApplicationStatus } from "@/lib/enrollment";
import { can, formatDate, formatDateTime } from "@/lib/finance";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, CheckCircle2, Copy, Eye, FileText, GraduationCap, Inbox, Loader2, Plus, Search, Send, Upload, UserCheck, XCircle,
} from "lucide-react";

const FILTERS: Array<{ value: string; label: string }> = [
  { value: "ENVIADA", label: "Por revisar" },
  { value: "REQUIERE_CORRECCION", label: "Requieren corrección" },
  { value: "APROBADA", label: "Listas para matricular" },
  { value: "BORRADOR", label: "Sin enviar" },
  { value: "MATRICULADA", label: "Matriculadas" },
  { value: "RECHAZADA", label: "Rechazadas" },
  { value: "", label: "Todas" },
];

const APPLIES_LABEL: Record<string, string> = { ALL: "Todos", MINOR: "Menores de edad", ADULT: "Mayores de edad" };
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Ocurrió un error");
const publicLink = () => `${window.location.origin}/inscripcion`;

function StatusBadge({ s }: { s: ApplicationStatus }) {
  return <Badge variant="outline" className={APPLICATION_STATUS[s].className}>{APPLICATION_STATUS[s].label}</Badge>;
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium break-words">{children || "—"}</p>
    </div>
  );
}

// ---------------------------------------------------------------- Visor de documento
function DocViewer({ doc, title, canReview, onClose, onApprove, onReject, busy }: {
  doc: StudentDocumentRow | null; title: string; canReview: boolean; busy: boolean;
  onClose: () => void; onApprove: () => void; onReject: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!doc) return;
    let revoked = false;
    let current: string | null = null;
    setUrl(null); setError(null);
    openStudentDocument(doc.id).then(u => { if (revoked) URL.revokeObjectURL(u); else { current = u; setUrl(u); } }).catch(e => setError(errMsg(e)));
    return () => { revoked = true; if (current) URL.revokeObjectURL(current); };
  }, [doc?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!doc) return null;
  const isPdf = doc.mimeType === "application/pdf";
  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent className="sm:max-w-[900px] h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Versión {doc.version} · subido {formatDateTime(doc.createdAt)} · {(doc.size / 1024).toFixed(0)} KB ·{" "}
            <Badge variant="outline" className={DOC_STATUS[doc.status].className}>{DOC_STATUS[doc.status].label}</Badge>
          </DialogDescription>
        </DialogHeader>
        <div className="flex-1 min-h-0 rounded-lg border bg-muted/30 overflow-auto flex items-center justify-center">
          {error ? <p className="text-destructive text-sm">{error}</p>
            : !url ? <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            : isPdf ? <iframe title={title} src={url} className="w-full h-full" />
            : <img src={url} alt={title} className="max-w-full max-h-full object-contain" />}
        </div>
        <DialogFooter className="gap-2">
          {url && <Button variant="ghost" asChild><a href={url} download={doc.fileName}>Descargar</a></Button>}
          <Button variant="outline" onClick={onClose}>Cerrar</Button>
          {canReview && doc.status === "EN_REVISION" && (
            <>
              <Button variant="outline" className="text-destructive" onClick={onReject} disabled={busy}><XCircle className="w-4 h-4 mr-1.5" />Rechazar</Button>
              <Button className="bg-success hover:bg-success/90 text-white" onClick={onApprove} disabled={busy}>
                {busy ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-1.5" />}Aprobar
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Rechazo de documento
function RejectDocDialog({ open, reasons, onOpenChange, onConfirm, busy }: {
  open: boolean; reasons: Record<string, string>; busy: boolean; onOpenChange: (v: boolean) => void; onConfirm: (code: string, note: string) => void;
}) {
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => { if (open) { setCode(""); setNote(""); } }, [open]);
  const valid = !!code && (code !== "OTRO" || note.trim().length >= 5);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Rechazar documento</DialogTitle>
          <DialogDescription>El aspirante verá el motivo y podrá subirlo de nuevo con su número y código.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Motivo</Label>
            <Select value={code} onValueChange={setCode}>
              <SelectTrigger><SelectValue placeholder="Elegir motivo" /></SelectTrigger>
              <SelectContent>{Object.entries(reasons).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rj-note">Observación para el aspirante {code !== "OTRO" && <span className="text-muted-foreground font-normal">(opcional)</span>}</Label>
            <Textarea id="rj-note" rows={3} maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="Ej.: la foto salió borrosa, tómela con buena luz y sin reflejos" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="destructive" disabled={!valid || busy} onClick={() => onConfirm(code, note.trim())}>{busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Rechazar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Detalle
function ApplicationSheet({ id, onClose, onEnroll }: { id: number | null; onClose: () => void; onEnroll: (a: ApplicationDetail) => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: a, isLoading } = useApplication(id);
  const review = useReviewDocument();
  const action = useApplicationAction();
  const [viewing, setViewing] = useState<{ doc: StudentDocumentRow; title: string } | null>(null);
  const [rejecting, setRejecting] = useState<StudentDocumentRow | null>(null);
  const [ask, setAsk] = useState<"correction" | "reject" | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadCode = useRef<string>("");

  const closed = a ? ["MATRICULADA", "RECHAZADA", "CANCELADA"].includes(a.status) : true;
  // Los documentos se revisan cuando el aspirante (o la sede por él) envió la solicitud
  const reviewable = a ? ["ENVIADA", "REQUIERE_CORRECCION"].includes(a.status) : false;

  const approve = async (doc: StudentDocumentRow) => {
    try {
      const r = await review.mutateAsync({ docId: doc.id, decision: "approve" });
      setViewing(null);
      toast({ title: "Documento aprobado", description: r.applicationStatus === "APROBADA" ? "Todos los obligatorios están aprobados: ya se puede matricular." : undefined });
    } catch (e) {
      toast({ title: "No se pudo aprobar", description: errMsg(e), variant: "destructive" });
    }
  };
  const reject = async (code: string, note: string) => {
    if (!rejecting) return;
    try {
      await review.mutateAsync({ docId: rejecting.id, decision: "reject", code, note });
      setRejecting(null); setViewing(null);
      toast({ title: "Documento rechazado", description: "El aspirante verá el motivo al consultar su solicitud." });
    } catch (e) {
      toast({ title: "No se pudo rechazar", description: errMsg(e), variant: "destructive" });
    }
  };
  const pickFile = (code: string) => { uploadCode.current = code; fileRef.current?.click(); };
  const onFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file || !a) return;
    setUploading(uploadCode.current);
    try {
      await staffUploadDocument(a.id, uploadCode.current, file);
      qc.invalidateQueries({ queryKey: ["applications"] });
      toast({ title: "Documento cargado", description: "Queda en revisión: apruébelo después de verlo." });
    } catch (e) {
      toast({ title: "No se pudo subir", description: errMsg(e), variant: "destructive" });
    } finally {
      setUploading(null);
    }
  };
  const runAction = async (kind: "correction" | "reject" | "submit", text?: string) => {
    if (!a) return;
    try {
      await action.mutateAsync({ id: a.id, action: kind, text });
      setAsk(null);
      toast({ title: kind === "submit" ? "Solicitud enviada a revisión" : kind === "correction" ? "Se pidió la corrección" : "Solicitud rechazada" });
    } catch (e) {
      toast({ title: "No se pudo completar", description: errMsg(e), variant: "destructive" });
    }
  };

  return (
    <Sheet open={!!id} onOpenChange={v => !v && onClose()}>
      <SheetContent className="w-full sm:max-w-2xl overflow-y-auto">
        {isLoading || !a ? (
          <div className="space-y-3 pt-8">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-16" />)}</div>
        ) : (
          <div className="space-y-6">
            <SheetHeader>
              <div className="flex items-center gap-2 flex-wrap"><span className="font-mono text-sm text-muted-foreground">{a.number}</span><StatusBadge s={a.status} />{a.isMinor && <Badge variant="outline">Menor de edad</Badge>}</div>
              <SheetTitle className="text-xl">{a.firstName} {a.lastName}</SheetTitle>
              <SheetDescription>{a.organization.name} · {a.className}{a.semester ? ` · semestre ${a.semester}` : ""}{a.sede ? ` · ${a.sede.name}` : ""}{a.session ? ` · ${a.session.name}` : ""}</SheetDescription>
            </SheetHeader>

            {a.existingStudent && (
              <div className="flex gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                <UserCheck className="w-4 h-4 mt-0.5 text-primary shrink-0" />
                <p>Ya es estudiante: <Link className="font-medium underline" to={`/estudiantes/${a.existingStudent.id}`}>{a.existingStudent.name} {a.existingStudent.lastName} ({a.existingStudent.admissionNo})</Link>. Al matricular se usa su ficha, no se crea otra.</p>
              </div>
            )}
            {a.otherApplications.length > 0 && (
              <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">
                <AlertTriangle className="w-4 h-4 mt-0.5 text-warning shrink-0" />
                <p>Hay otras solicitudes con el mismo documento: {a.otherApplications.map(o => `${o.number} (${APPLICATION_STATUS[o.status].label.toLowerCase()})`).join(", ")}.</p>
              </div>
            )}
            {a.status === "REQUIERE_CORRECCION" && a.correctionNote && <p className="rounded-lg bg-destructive/5 p-3 text-sm"><b>Corrección pedida:</b> {a.correctionNote}</p>}
            {a.status === "RECHAZADA" && a.decisionReason && <p className="rounded-lg bg-muted p-3 text-sm"><b>Motivo del rechazo:</b> {a.decisionReason}</p>}
            {a.status === "BORRADOR" && <p className="rounded-lg bg-muted p-3 text-sm">El aspirante aún no la envía. Los documentos se revisan cuando la envíe (o cuando la sede la envíe por él).</p>}

            {/* Acciones */}
            {!closed && (
              <div className="flex flex-wrap gap-2">
                {a.status === "APROBADA" && <Button onClick={() => onEnroll(a)}><GraduationCap className="w-4 h-4 mr-1.5" />Matricular</Button>}
                {["BORRADOR", "REQUIERE_CORRECCION"].includes(a.status) && (
                  <Button variant="outline" onClick={() => runAction("submit")} disabled={action.isPending}><Send className="w-4 h-4 mr-1.5" />Enviar a revisión por el aspirante</Button>
                )}
                {["ENVIADA", "APROBADA", "REQUIERE_CORRECCION"].includes(a.status) && <Button variant="outline" onClick={() => setAsk("correction")}>Pedir corrección</Button>}
                <Button variant="ghost" className="text-destructive" onClick={() => setAsk("reject")}>Rechazar solicitud</Button>
              </div>
            )}

            {/* Documentos */}
            <section className="space-y-2">
              <h3 className="font-semibold">Documentos</h3>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={onFile} />
              <div className="divide-y rounded-lg border">
                {a.requirements.map(r => {
                  const d = r.current;
                  const st = d ? d.status : "PENDIENTE";
                  const older = a.documents.filter(x => x.requirementCode === r.code && x.id !== d?.id).length;
                  return (
                    <div key={r.code} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="font-medium text-sm">{r.name}{!r.required && <span className="text-muted-foreground font-normal"> (opcional)</span>}</p>
                        <div className="flex flex-wrap items-center gap-2 mt-0.5">
                          <Badge variant="outline" className={DOC_STATUS[st].className}>{DOC_STATUS[st].label}</Badge>
                          {d?.status === "RECHAZADO" && <span className="text-xs text-destructive">{a.rejectionReasons[d.rejectionCode || ""] || d.rejectionCode}{d.rejectionNote ? `: ${d.rejectionNote}` : ""}</span>}
                          {older > 0 && <span className="text-xs text-muted-foreground">{older} versión(es) anterior(es) guardada(s)</span>}
                        </div>
                      </div>
                      <div className="flex gap-1.5 shrink-0">
                        {d && <Button size="sm" variant="outline" onClick={() => setViewing({ doc: d, title: r.name })}><Eye className="w-4 h-4 mr-1" />Ver</Button>}
                        {reviewable && d?.status === "EN_REVISION" && (
                          <>
                            <Button size="sm" variant="outline" className="text-success" onClick={() => approve(d)} disabled={review.isPending} aria-label="Aprobar"><CheckCircle2 className="w-4 h-4" /></Button>
                            <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRejecting(d)} aria-label="Rechazar"><XCircle className="w-4 h-4" /></Button>
                          </>
                        )}
                        {!closed && (
                          <Button size="sm" variant="ghost" onClick={() => pickFile(r.code)} disabled={!!uploading} title="Cargar el documento en nombre del aspirante (por ejemplo, si lo trajo en papel)">
                            {uploading === r.code ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Datos */}
            <section className="space-y-3">
              <h3 className="font-semibold">Datos del aspirante</h3>
              <div className="grid grid-cols-2 gap-3 rounded-lg border p-3">
                <Info label="Documento">{DOC_TYPE_LABEL[a.docType] || a.docType} {a.docNumber}</Info>
                <Info label="Nacimiento">{a.birthDate ? formatDate(a.birthDate) : null}</Info>
                <Info label="Sexo">{a.gender}</Info>
                <Info label="Teléfono">{a.phone}</Info>
                <Info label="Correo">{a.email}</Info>
                <Info label="Dirección">{a.data?.address}</Info>
                <Info label="Lugar de nacimiento">{a.data?.birthPlace}</Info>
                <Info label="EPS">{a.data?.eps}</Info>
              </div>
              {a.isMinor && (
                <div className="grid grid-cols-2 gap-3 rounded-lg border p-3">
                  <Info label="Acudiente">{a.guardianName}</Info>
                  <Info label="Parentesco">{RELATIONSHIP_LABEL[a.guardianRelationship || ""] || a.guardianRelationship}</Info>
                  <Info label="Documento del acudiente">{a.guardianDocType ? `${a.guardianDocType} ` : ""}{a.guardianDoc}</Info>
                  <Info label="Teléfono del acudiente">{a.guardianPhone}</Info>
                  <Info label="Correo del acudiente">{a.guardianEmail}</Info>
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="font-semibold">Autorización de datos</h3>
              {a.acceptances.length === 0 ? <p className="text-sm text-muted-foreground">Sin registro.</p> : a.acceptances.map(x => (
                <p key={x.id} className="text-sm">
                  Aceptó <b>{x.acceptedName}</b> ({x.acceptedDoc}){x.onBehalf === "MINOR" ? " como acudiente del menor" : ""} · versión {x.legalVersion.version} · {formatDateTime(x.createdAt)}{x.ip ? ` · IP ${x.ip}` : ""}
                </p>
              ))}
            </section>

            {a.history.length > 0 && (
              <section className="space-y-2">
                <h3 className="font-semibold">Historial</h3>
                <ol className="space-y-1.5 text-sm">
                  {a.history.map(h => <li key={h.id} className="flex gap-2"><span className="text-muted-foreground whitespace-nowrap">{formatDateTime(h.createdAt)}</span><span>{h.summary}{h.userName ? ` — ${h.userName}` : ""}</span></li>)}
                </ol>
              </section>
            )}
          </div>
        )}

        <DocViewer
          doc={viewing?.doc || null} title={viewing?.title || ""} canReview={reviewable} busy={review.isPending}
          onClose={() => setViewing(null)} onApprove={() => viewing && approve(viewing.doc)} onReject={() => viewing && setRejecting(viewing.doc)}
        />
        <RejectDocDialog open={!!rejecting} reasons={a?.rejectionReasons || {}} busy={review.isPending} onOpenChange={v => !v && setRejecting(null)} onConfirm={reject} />
        <ReasonDialog
          open={!!ask} onOpenChange={v => !v && setAsk(null)}
          title={ask === "correction" ? "Pedir corrección" : "Rechazar solicitud"}
          description={ask === "correction" ? "El aspirante verá esta nota al consultar su solicitud y podrá corregir." : "La solicitud se cierra y no se podrá matricular desde ella."}
          label={ask === "correction" ? "Qué debe corregir" : "Motivo"}
          hint={ask === "correction" ? "Escríbalo en palabras sencillas: lo lee el aspirante." : undefined}
          confirmLabel={ask === "correction" ? "Pedir corrección" : "Rechazar"}
          destructive={ask === "reject"} minLength={5} loading={action.isPending}
          onConfirm={text => runAction(ask!, text)}
        />
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------------------- Configuración
function RequirementRow({ r, orgId }: { r?: RegistrationConfigOrg["requirements"][number]; orgId: number }) {
  const { toast } = useToast();
  const save = useSaveRequirement();
  const [f, setF] = useState({ name: r?.name || "", description: r?.description || "", required: r?.required ?? true, appliesTo: r?.appliesTo || "ALL", active: r?.active ?? true });
  const dirty = !r ? f.name.trim().length >= 3 : f.name !== r.name || (f.description || "") !== (r.description || "") || f.required !== r.required || f.appliesTo !== r.appliesTo || f.active !== r.active;
  const submit = async () => {
    try {
      await save.mutateAsync({ id: r?.id, organizationId: orgId, ...f });
      toast({ title: r ? "Documento actualizado" : "Documento agregado" });
      if (!r) setF({ name: "", description: "", required: true, appliesTo: "ALL", active: true });
    } catch (e) {
      toast({ title: "No se pudo guardar", description: errMsg(e), variant: "destructive" });
    }
  };
  return (
    <TableRow className={r && !r.active ? "opacity-60" : ""}>
      <TableCell className="min-w-[200px]">
        <Input className="h-8" value={f.name} placeholder="Nuevo documento…" onChange={e => setF({ ...f, name: e.target.value })} />
        <Input className="h-8 mt-1 text-xs" value={f.description} placeholder="Ayuda para el aspirante (opcional)" onChange={e => setF({ ...f, description: e.target.value })} />
      </TableCell>
      <TableCell>
        <Select value={f.appliesTo} onValueChange={v => setF({ ...f, appliesTo: v as "ALL" | "MINOR" | "ADULT" })}>
          <SelectTrigger className="h-8 w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(APPLIES_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
        </Select>
      </TableCell>
      <TableCell><Switch checked={f.required} onCheckedChange={v => setF({ ...f, required: v })} aria-label="Obligatorio" /></TableCell>
      <TableCell>{r && <Switch checked={f.active} onCheckedChange={v => setF({ ...f, active: v })} aria-label="Activo" />}</TableCell>
      <TableCell className="text-right">{dirty && <Button size="sm" onClick={submit} disabled={save.isPending}>{r ? "Guardar" : <><Plus className="w-4 h-4 mr-1" />Agregar</>}</Button>}</TableCell>
    </TableRow>
  );
}

function LegalDialog({ org, onClose }: { org: RegistrationConfigOrg | null; onClose: () => void }) {
  const { toast } = useToast();
  const mut = useNewLegalVersion();
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  useEffect(() => { if (org) { setTitle(org.legal?.title || "Autorización para el tratamiento de datos personales"); setText(org.legal?.text || ""); } }, [org]);
  if (!org) return null;
  const save = async () => {
    try {
      await mut.mutateAsync({ organizationId: org.id, title, text });
      toast({ title: "Nueva versión publicada", description: "Las solicitudes nuevas la aceptan; las anteriores conservan la versión que aceptaron." });
      onClose();
    } catch (e) {
      toast({ title: "No se pudo guardar", description: errMsg(e), variant: "destructive" });
    }
  };
  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent className="sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>Autorización de datos · {org.name}</DialogTitle>
          <DialogDescription>Guardar crea una versión nueva; la anterior queda guardada con quienes la aceptaron. Pase el texto por revisión de un abogado antes de abrir las inscripciones.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="lg-title">Título</Label><Input id="lg-title" value={title} onChange={e => setTitle(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="lg-text">Texto</Label><Textarea id="lg-text" rows={16} value={text} onChange={e => setText(e.target.value)} className="font-mono text-xs" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={save} disabled={mut.isPending || text.trim().length < 100 || text.trim() === org.legal?.text}>Publicar versión nueva</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConfigTab() {
  const { toast } = useToast();
  const { data, isLoading } = useRegistrationConfig(true);
  const setOpen = useSetRegistrationOpen();
  const [legalFor, setLegalFor] = useState<RegistrationConfigOrg | null>(null);
  if (isLoading || !data) return <Skeleton className="h-48" />;
  const toggle = async (o: RegistrationConfigOrg, open: boolean) => {
    try {
      await setOpen.mutateAsync({ organizationId: o.id, open });
      toast({ title: open ? `Inscripciones de ${o.name} abiertas` : `Inscripciones de ${o.name} cerradas` });
    } catch (e) {
      toast({ title: "No se pudo cambiar", description: errMsg(e), variant: "destructive" });
    }
  };
  return (
    <div className="space-y-6">
      {data.map(o => (
        <div key={o.id} className="rounded-xl border bg-card">
          <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold">{o.name}</h2>
              <p className="text-sm text-muted-foreground">{o.registrationOpen ? "Recibiendo inscripciones en línea." : "Cerradas: el formulario público no muestra esta institución."}</p>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor={`open-${o.id}`} className="text-sm">{o.registrationOpen ? "Abiertas" : "Cerradas"}</Label>
              <Switch id={`open-${o.id}`} checked={o.registrationOpen} disabled={setOpen.isPending} onCheckedChange={v => toggle(o, v)} />
            </div>
          </div>
          <div className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Documentos que se piden</h3>
            </div>
            <Table>
              <TableHeader><TableRow><TableHead>Documento</TableHead><TableHead>A quién</TableHead><TableHead>Obligatorio</TableHead><TableHead>Activo</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {o.requirements.map(r => <RequirementRow key={`${r.id}-${r.name}-${r.required}-${r.appliesTo}-${r.active}`} r={r} orgId={o.id} />)}
                <RequirementRow key={`new-${o.requirements.length}`} orgId={o.id} />
              </TableBody>
            </Table>
          </div>
          <div className="border-t p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm">
              <p className="font-semibold">Autorización de datos personales (Ley 1581 de 2012)</p>
              <p className="text-muted-foreground">{o.legal ? `Versión ${o.legal.version} · ${formatDate(o.legal.createdAt)}` : "Sin texto: no se pueden abrir las inscripciones."}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => setLegalFor(o)}><FileText className="w-4 h-4 mr-1.5" />Ver o cambiar texto</Button>
          </div>
        </div>
      ))}
      <LegalDialog org={legalFor} onClose={() => setLegalFor(null)} />
    </div>
  );
}

// ---------------------------------------------------------------- Página
export default function Solicitudes() {
  const { user } = useAuth();
  const { organizations } = useOrganization();
  const { toast } = useToast();
  const allowed = can(user?.role, "APPLICATIONS_REVIEW");
  const canConfig = can(user?.role, "APPLICATIONS_CONFIG");
  const [status, setStatus] = useState("ENVIADA");
  const [orgFilter, setOrgFilter] = useState("all");
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [enroll, setEnroll] = useState<{ open: boolean; preset?: MatricularPreset }>({ open: false });
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  const { data, isLoading } = useApplications({ status: status || undefined, organizationId: orgFilter === "all" ? null : Number(orgFilter), q: debounced || undefined });

  if (!allowed) return <MainLayout><p className="text-muted-foreground">No tiene permisos para revisar inscripciones.</p></MainLayout>;

  const startEnroll = (a: ApplicationDetail) => {
    setOpenId(null);
    setEnroll({
      open: true,
      preset: {
        applicationId: a.id, applicationNumber: a.number, studentId: a.existingStudent?.id ?? null,
        studentLabel: `${a.firstName} ${a.lastName}`, organizationId: a.organizationId, sessionId: a.academicSessionId,
        classId: a.targetClassId, sedeId: a.sedeId, semester: a.semester,
      },
    });
  };
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(publicLink()); toast({ title: "Enlace copiado", description: publicLink() }); }
    catch { toast({ title: publicLink() }); }
  };
  const counts = data?.counts || {};

  return (
    <MainLayout>
      <div className="space-y-6 animate-fade-in">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-2xl md:text-3xl font-heading font-bold text-foreground">Inscripciones en línea</h1>
            <p className="text-muted-foreground mt-1">Los aspirantes llenan sus datos y suben documentos; aquí se revisan y, cuando todo está aprobado, se matriculan.</p>
          </div>
          <Button variant="outline" onClick={copyLink}><Copy className="w-4 h-4 mr-2" />Copiar enlace público</Button>
        </div>

        <Tabs defaultValue="bandeja">
          {canConfig && (
            <TabsList>
              <TabsTrigger value="bandeja">Bandeja</TabsTrigger>
              <TabsTrigger value="config">Configuración</TabsTrigger>
            </TabsList>
          )}

          <TabsContent value="bandeja" className="mt-4 space-y-4">
            <div className="flex flex-wrap gap-2">
              {FILTERS.map(f => {
                const n = f.value ? counts[f.value] || 0 : Object.values(counts).reduce((a, b) => a + b, 0);
                return (
                  <Button key={f.value || "all"} size="sm" variant={status === f.value ? "default" : "outline"} onClick={() => setStatus(f.value)}>
                    {f.label}<span className={`ml-1.5 rounded-full px-1.5 text-xs ${status === f.value ? "bg-white/20" : "bg-muted"}`}>{n}</span>
                  </Button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-3">
              <div className="relative w-full sm:w-[320px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input className="pl-9" placeholder="Nombre, documento o número de solicitud" value={q} onChange={e => setQ(e.target.value)} />
              </div>
              <Select value={orgFilter} onValueChange={setOrgFilter}>
                <SelectTrigger className="w-[220px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas las instituciones</SelectItem>
                  {organizations.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="rounded-xl border bg-card">
              {isLoading ? (
                <div className="p-4 space-y-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-12" />)}</div>
              ) : !data?.applications.length ? (
                <div className="p-10 text-center text-muted-foreground">
                  <Inbox className="w-8 h-8 mx-auto mb-2" />
                  {status === "ENVIADA" ? "No hay solicitudes por revisar." : "No hay solicitudes con este filtro."}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Solicitud</TableHead>
                      <TableHead>Aspirante</TableHead>
                      <TableHead className="hidden md:table-cell">Quiere estudiar</TableHead>
                      <TableHead>Documentos</TableHead>
                      <TableHead>Estado</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.applications.map(a => (
                      <TableRow key={a.id} className="cursor-pointer" onClick={() => setOpenId(a.id)}>
                        <TableCell>
                          <span className="font-mono text-sm">{a.number}</span>
                          <p className="text-xs text-muted-foreground">{formatDate(a.submittedAt || a.createdAt)}</p>
                        </TableCell>
                        <TableCell>
                          <p className="font-medium">{a.firstName} {a.lastName}</p>
                          <p className="text-xs text-muted-foreground">
                            {a.docType} {a.docNumber}{a.isMinor ? " · menor" : ""}
                            {a.existingStudent && <span className="text-primary"> · ya es estudiante</span>}
                            {a.possibleDuplicate && <span className="text-warning"> · posible duplicado</span>}
                          </p>
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-sm">{a.className}<p className="text-xs text-muted-foreground">{a.organization.name}</p></TableCell>
                        <TableCell className="text-sm">
                          {a.docs.total === 0 ? <span className="text-muted-foreground">Ninguno subido</span> : <><span className="text-success">{a.docs.approved}</span> de {a.docs.total} aprobados</>}
                          {a.docs.pending > 0 && <span className="text-warning"> · {a.docs.pending} por revisar</span>}
                          {a.docs.rejected > 0 && <span className="text-destructive"> · {a.docs.rejected} rechazado(s)</span>}
                        </TableCell>
                        <TableCell><StatusBadge s={a.status} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </TabsContent>

          {canConfig && <TabsContent value="config" className="mt-4"><ConfigTab /></TabsContent>}
        </Tabs>
      </div>

      <ApplicationSheet id={openId} onClose={() => setOpenId(null)} onEnroll={startEnroll} />
      <MatricularDialog open={enroll.open} onOpenChange={v => setEnroll(e => ({ ...e, open: v }))} preset={enroll.preset} />
    </MainLayout>
  );
}
