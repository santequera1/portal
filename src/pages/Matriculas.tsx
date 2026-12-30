import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MainLayout } from "@/components/layout/MainLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SedeFilter } from "@/components/SedeFilter";
import { ReasonDialog } from "@/components/finance/ReasonDialog";
import { MatricularDialog, type MatricularPreset } from "@/components/enrollment/MatricularDialog";
import { useAuth } from "@/contexts/AuthContext";
import { useOrganization } from "@/contexts/OrganizationContext";
import { useToast } from "@/hooks/use-toast";
import {
  useCreatePeriod, useEnrollmentList, useEnrollmentOptions, useEnrollmentStatus, usePendingEnrollments, usePeriods, useUpdateClassPeriod,
  useVoidEnrollmentRequest,
} from "@/hooks/useEnrollments";
import { CLOSING_LABEL, ENROLLMENT_STATUS, placementLabel, studentName, type ClassOption, type Enrollment, type EnrollmentStatus } from "@/lib/enrollment";
import { can, formatDate } from "@/lib/finance";
import { CalendarRange, ClipboardCheck, GraduationCap, Loader2, MoreHorizontal, Plus, RefreshCw, Search, Sparkles, Users } from "lucide-react";

const SOURCE_LABEL: Record<string, string> = { MANUAL: "En sede", INSCRIPCION: "Inscripción en línea", HISTORICO: "Histórica 2026" };

function Stat({ icon: Icon, label, value, hint }: { icon: React.ElementType; label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="w-4 h-4" />{label}</div>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- Cambiar estado
function StatusDialog({ e, onClose }: { e: Enrollment | null; onClose: () => void }) {
  const { toast } = useToast();
  const mut = useEnrollmentStatus();
  const [status, setStatus] = useState<string>("RETIRADA");
  const [reason, setReason] = useState("");
  useEffect(() => { if (e) { setStatus(e.status === "ACTIVA" ? "RETIRADA" : "ACTIVA"); setReason(""); } }, [e]);
  if (!e) return null;
  const choices = e.status === "ACTIVA" ? Object.entries(CLOSING_LABEL) : [["ACTIVA", "Reabrir (vuelve a activa)"]];
  const save = async () => {
    try {
      await mut.mutateAsync({ id: e.id, status, reason: reason.trim() });
      toast({ title: "Estado actualizado" });
      onClose();
    } catch (err) {
      toast({ title: "No se pudo cambiar", description: (err as Error).message, variant: "destructive" });
    }
  };
  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Cambiar estado de la matrícula</DialogTitle>
          <DialogDescription>{e.number || "Matrícula histórica"} · {studentName(e.student)} · {placementLabel(e)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Nuevo estado</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{choices.map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
            </Select>
            {status === "RETIRADA" && <p className="text-xs text-muted-foreground">La ficha del estudiante queda inactiva. Sus cuotas no se anulan solas: si no debe pagarlas, solicite anularlas en Finanzas.</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="st-reason">Motivo</Label>
            <Textarea id="st-reason" rows={3} value={reason} onChange={ev => setReason(ev.target.value)} placeholder="Ej.: el acudiente informó el retiro por traslado de ciudad" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={save} disabled={reason.trim().length < 5 || mut.isPending}>{mut.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Nuevo periodo
function NewPeriodDialog({ open, onOpenChange, orgs }: { open: boolean; onOpenChange: (v: boolean) => void; orgs: Array<{ id: number; name: string }> }) {
  const { toast } = useToast();
  const mut = useCreatePeriod();
  const [f, setF] = useState({ organizationId: 0, name: "", type: "ANUAL", startDate: "", endDate: "" });
  useEffect(() => { if (open) setF({ organizationId: orgs[0]?.id || 0, name: "", type: "ANUAL", startDate: "", endDate: "" }); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    try {
      await mut.mutateAsync(f);
      toast({ title: `Periodo ${f.name} creado` });
      onOpenChange(false);
    } catch (e) {
      toast({ title: "No se pudo crear", description: (e as Error).message, variant: "destructive" });
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Nuevo periodo</DialogTitle>
          <DialogDescription>Minerva trabaja por año («2028»). Fundisalud por semestre («2028-1», «2028-2»).</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Institución</Label>
            <Select value={String(f.organizationId || "")} onValueChange={v => setF({ ...f, organizationId: Number(v) })}>
              <SelectTrigger><SelectValue placeholder="Elegir" /></SelectTrigger>
              <SelectContent>{orgs.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label htmlFor="np-name">Nombre</Label><Input id="np-name" value={f.name} maxLength={20} placeholder="2028-1" onChange={e => setF({ ...f, name: e.target.value })} /></div>
          <div className="space-y-1.5">
            <Label>Tipo</Label>
            <Select value={f.type} onValueChange={v => setF({ ...f, type: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="ANUAL">Anual</SelectItem><SelectItem value="SEMESTRAL">Semestral</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label htmlFor="np-start">Inicia</Label><Input id="np-start" type="date" value={f.startDate} onChange={e => setF({ ...f, startDate: e.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="np-end">Termina</Label><Input id="np-end" type="date" value={f.endDate} onChange={e => setF({ ...f, endDate: e.target.value })} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={save} disabled={!f.organizationId || f.name.trim().length < 4 || !f.startDate || !f.endDate || mut.isPending}>Crear</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ClassPeriodRow({ c, canManage }: { c: ClassOption; canManage: boolean }) {
  const { toast } = useToast();
  const mut = useUpdateClassPeriod();
  const [type, setType] = useState(c.periodType);
  const [sem, setSem] = useState<string>(c.totalSemesters ? String(c.totalSemesters) : "");
  const [fee, setFee] = useState(c.enrollmentFee ? Math.round(c.enrollmentFee) : 0);
  const [tuition, setTuition] = useState(c.tuitionAmount ? Math.round(c.tuitionAmount) : 0);
  const [months, setMonths] = useState<string>(c.installments ? String(c.installments) : "");
  const dirty = type !== c.periodType || (sem ? Number(sem) : null) !== (c.totalSemesters ?? null) || fee !== Math.round(c.enrollmentFee || 0)
    || tuition !== Math.round(c.tuitionAmount || 0) || (months ? Number(months) : null) !== (c.installments ?? null);
  const save = async () => {
    try {
      await mut.mutateAsync({ id: c.id, periodType: type, totalSemesters: sem ? Number(sem) : null, enrollmentFee: fee || null, tuitionAmount: tuition || null, installments: tuition && months ? Number(months) : null });
      toast({ title: `${c.name} actualizado` });
    } catch (e) {
      toast({ title: "No se pudo guardar", description: (e as Error).message, variant: "destructive" });
    }
  };
  return (
    <TableRow>
      <TableCell className="font-medium">{c.name}</TableCell>
      <TableCell>
        <Select value={type} onValueChange={v => setType(v as ClassOption["periodType"])} disabled={!canManage}>
          <SelectTrigger className="h-8 w-[130px]"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="ANUAL">Anual</SelectItem><SelectItem value="SEMESTRAL">Semestral</SelectItem></SelectContent>
        </Select>
      </TableCell>
      <TableCell>
        <Input className="h-8 w-[90px]" type="number" min={1} max={12} disabled={!canManage} value={sem} placeholder={c.category === "TECNICA" ? "¿?" : "—"} onChange={e => setSem(e.target.value)} />
      </TableCell>
      <TableCell>
        <div className="relative w-[130px]">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">$</span>
          <Input className="h-8 pl-6 text-right font-mono" inputMode="numeric" aria-label={`Matrícula máxima de ${c.name}`} disabled={!canManage}
            value={fee ? fee.toLocaleString("es-CO") : ""} placeholder="Según plan"
            onChange={e => setFee(Number(e.target.value.replace(/\D/g, "")) || 0)} />
        </div>
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1.5">
          <div className="relative w-[120px]">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">$</span>
            <Input className="h-8 pl-6 text-right font-mono" inputMode="numeric" aria-label={`Pensión mensual de ${c.name}`} disabled={!canManage}
              value={tuition ? tuition.toLocaleString("es-CO") : ""} placeholder="Según plan"
              onChange={e => setTuition(Number(e.target.value.replace(/\D/g, "")) || 0)} />
          </div>
          <span className="text-xs text-muted-foreground">×</span>
          <Input className="h-8 w-[56px]" type="number" min={1} max={24} aria-label={`Meses de pensión de ${c.name}`} disabled={!canManage || !tuition} value={months} placeholder="—" onChange={e => setMonths(e.target.value)} />
        </div>
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {c.isProgram || sem ? "Programa: el estudiante avanza de semestre en el mismo curso" : type === "SEMESTRAL" ? "Dura un semestre: matrícula nueva al pasar al siguiente" : "Matrícula una vez al año"}
      </TableCell>
      <TableCell className="text-right">{canManage && dirty && <Button size="sm" onClick={save} disabled={mut.isPending}>Guardar</Button>}</TableCell>
    </TableRow>
  );
}

export default function Matriculas() {
  const { user } = useAuth();
  const { selectedOrgId } = useOrganization();
  const { toast } = useToast();
  const allowed = can(user?.role, "ENROLL");
  const { data: options, isLoading } = useEnrollmentOptions(allowed);
  const canManage = !!options?.canManage;

  const [orgId, setOrgId] = useState<number | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [tab, setTab] = useState("pendientes");
  const [q, setQ] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sedeId, setSedeId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<{ open: boolean; preset?: MatricularPreset }>({ open: false });
  const [statusFor, setStatusFor] = useState<Enrollment | null>(null);
  const [voidFor, setVoidFor] = useState<Enrollment | null>(null);
  const [newPeriod, setNewPeriod] = useState(false);
  const voidReq = useVoidEnrollmentRequest();

  // Institución: la del encabezado si está; si no, la primera
  useEffect(() => {
    if (!options) return;
    const o = options.organizations.find(x => x.id === selectedOrgId) || options.organizations[0];
    if (o && o.id !== orgId) { setOrgId(o.id); setSedeId(null); setSessionId(o.currentSessionId ?? o.sessions[o.sessions.length - 1]?.id ?? null); }
  }, [options, selectedOrgId]); // eslint-disable-line react-hooks/exhaustive-deps

  const org = options?.organizations.find(o => o.id === orgId);
  const session = org?.sessions.find(s => s.id === sessionId);
  const pending = usePendingEnrollments(sessionId);
  const list = useEnrollmentList({ sessionId, classId: classFilter === "all" ? null : Number(classFilter), status: statusFilter === "all" ? undefined : statusFilter, q: q.trim() || undefined }, tab === "matriculados");
  const allInSession = useEnrollmentList({ sessionId });
  const periods = usePeriods(allowed && tab === "periodos");

  const inSede = (e: { sedeId: number | null }) => sedeId === null || e.sedeId === sedeId;
  const pendingInSede = useMemo(() => (pending.data || []).filter(r => inSede(r.enrollment)), [pending.data, sedeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const pendingRows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return pendingInSede.filter(r => !t || `${studentName(r.student)} ${r.student.numeroIdentificacion || ""} ${r.student.admissionNo}`.toLowerCase().includes(t));
  }, [pendingInSede, q]);
  const listRows = useMemo(() => (list.data || []).filter(inSede), [list.data, sedeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const enrolledCount = (allInSession.data || []).filter(e => e.status !== "ANULADA" && inSede(e)).length;
  const midYear = pendingInSede.filter(r => r.kind === "MITAD_DE_AÑO").length;

  const openFor = (studentId: number, label: string) => setDialog({ open: true, preset: { studentId, studentLabel: label, organizationId: orgId, sessionId } });

  // Acción rápida desde Ctrl+K: /matriculas?accion=matricular abre el asistente
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (params.get("accion") !== "matricular" || !orgId) return;
    setDialog({ open: true, preset: { organizationId: orgId, sessionId } });
    setParams({}, { replace: true });
  }, [params, orgId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!allowed) {
    return <MainLayout><p className="text-muted-foreground">No tiene permisos para matricular.</p></MainLayout>;
  }

  return (
    <MainLayout>
      <div className="space-y-6 animate-fade-in">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-2xl md:text-3xl font-heading font-bold text-foreground">Matrículas</h1>
            <p className="text-muted-foreground mt-1">Quién cursa qué en cada periodo. Minerva matricula por año (Ciclo V pasa a Ciclo VI a mitad de año); Fundisalud por semestre.</p>
          </div>
          <Button onClick={() => setDialog({ open: true, preset: { organizationId: orgId, sessionId } })}><Plus className="w-4 h-4 mr-2" />Matricular</Button>
        </div>

        <div className="flex flex-wrap gap-3">
          <Select value={orgId ? String(orgId) : ""} onValueChange={v => { const o = options?.organizations.find(x => x.id === Number(v)); setOrgId(Number(v)); setSedeId(null); setSessionId(o?.currentSessionId ?? null); setClassFilter("all"); }}>
            <SelectTrigger className="w-[230px]"><SelectValue placeholder="Institución" /></SelectTrigger>
            <SelectContent>{options?.organizations.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={sessionId ? String(sessionId) : ""} onValueChange={v => setSessionId(Number(v))}>
            <SelectTrigger className="w-[170px]"><SelectValue placeholder="Periodo" /></SelectTrigger>
            <SelectContent>{org?.sessions.map(s => <SelectItem key={s.id} value={String(s.id)}>Periodo {s.name}</SelectItem>)}</SelectContent>
          </Select>
          <SedeFilter sedes={org?.sedes || []} value={sedeId} onChange={setSedeId} />
          {session && <p className="self-center text-sm text-muted-foreground">{session.type === "ANUAL" ? "Anual" : "Semestral"} · {formatDate(session.startDate)} a {formatDate(session.endDate)}</p>}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Stat icon={Users} label={`Matriculados en ${session?.name || "el periodo"}`} value={isLoading || allInSession.isLoading ? "…" : enrolledCount} />
          <Stat icon={RefreshCw} label="Por matricular" value={pending.isLoading ? "…" : pendingInSede.length} hint="Tienen matrícula activa de un periodo anterior" />
          <Stat icon={Sparkles} label="Paso de mitad de año" value={pending.isLoading ? "…" : midYear} hint="Ciclo V → Ciclo VI, con matrícula y cobro propios" />
        </div>

        <Tabs value={tab} onValueChange={setTab}>
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <TabsList>
              <TabsTrigger value="pendientes">Por matricular</TabsTrigger>
              <TabsTrigger value="matriculados">Matriculados</TabsTrigger>
              <TabsTrigger value="periodos">Periodos y cursos</TabsTrigger>
            </TabsList>
            {tab !== "periodos" && (
              <div className="relative md:w-[320px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input className="pl-9" placeholder="Buscar estudiante o documento" value={q} onChange={e => setQ(e.target.value)} />
              </div>
            )}
          </div>

          {/* Por matricular */}
          <TabsContent value="pendientes" className="mt-4">
            <div className="rounded-xl border bg-card">
              {pending.isLoading ? (
                <div className="p-4 space-y-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-10" />)}</div>
              ) : pendingRows.length === 0 ? (
                <div className="p-10 text-center text-muted-foreground">
                  <ClipboardCheck className="w-8 h-8 mx-auto mb-2" />
                  {q ? "Nadie coincide con la búsqueda." : `No hay estudiantes pendientes de matricular en ${session?.name || "este periodo"}.`}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Estudiante</TableHead>
                      <TableHead>Viene de</TableHead>
                      <TableHead>Qué toca</TableHead>
                      <TableHead className="hidden lg:table-cell">Contacto</TableHead>
                      <TableHead className="text-right" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pendingRows.map(r => (
                      <TableRow key={`${r.kind}-${r.enrollment.id}`}>
                        <TableCell>
                          <Link to={`/estudiantes/${r.student.id}`} className="font-medium hover:underline">{studentName(r.student)}</Link>
                          <p className="text-xs text-muted-foreground">{r.student.numeroIdentificacion || r.student.admissionNo}</p>
                        </TableCell>
                        <TableCell className="text-sm">{placementLabel(r.enrollment)}<p className="text-xs text-muted-foreground">{r.enrollment.session?.name}{r.enrollment.sedeId && org?.sedes.find(s => s.id === r.enrollment.sedeId) ? ` · ${org.sedes.find(s => s.id === r.enrollment.sedeId)!.name}` : ""}</p></TableCell>
                        <TableCell>
                          {r.kind === "MITAD_DE_AÑO"
                            ? <Badge variant="outline" className="bg-warning/10 text-warning border-warning/20">Mitad de año → {r.next?.name}</Badge>
                            : <Badge variant="outline">Renovar matrícula</Badge>}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell text-sm text-muted-foreground">{r.student.acudienteTelefono || r.student.phone || "—"}</TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" onClick={() => openFor(r.student.id, studentName(r.student))}><GraduationCap className="w-4 h-4 mr-1.5" />Matricular</Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </TabsContent>

          {/* Matriculados */}
          <TabsContent value="matriculados" className="mt-4 space-y-3">
            <div className="flex flex-wrap gap-3">
              <Select value={classFilter} onValueChange={setClassFilter}>
                <SelectTrigger className="w-[220px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los cursos</SelectItem>
                  {org?.classes.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los estados</SelectItem>
                  {(Object.keys(ENROLLMENT_STATUS) as EnrollmentStatus[]).map(s => <SelectItem key={s} value={s}>{ENROLLMENT_STATUS[s].label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="rounded-xl border bg-card">
              {list.isLoading ? (
                <div className="p-4 space-y-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-10" />)}</div>
              ) : !listRows.length ? (
                <div className="p-10 text-center text-muted-foreground">No hay matrículas con estos filtros.</div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Matrícula</TableHead>
                      <TableHead>Estudiante</TableHead>
                      <TableHead>Cursa</TableHead>
                      <TableHead className="hidden lg:table-cell">Origen</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {listRows.map(e => (
                      <TableRow key={e.id} className={e.status === "ANULADA" ? "opacity-60" : ""}>
                        <TableCell>
                          <span className="font-mono text-sm">{e.number || "—"}</span>
                          <p className="text-xs text-muted-foreground">{formatDate(e.enrolledAt)}</p>
                        </TableCell>
                        <TableCell>
                          <Link to={`/estudiantes/${e.studentId}`} className="font-medium hover:underline">{studentName(e.student)}</Link>
                          <p className="text-xs text-muted-foreground">{e.student?.numeroIdentificacion || e.student?.admissionNo}</p>
                        </TableCell>
                        <TableCell className="text-sm">{placementLabel(e)}{e.sedeName && <p className="text-xs text-muted-foreground">{e.sedeName}</p>}</TableCell>
                        <TableCell className="hidden lg:table-cell text-sm text-muted-foreground">{SOURCE_LABEL[e.source] || e.source}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={ENROLLMENT_STATUS[e.status].className}>{ENROLLMENT_STATUS[e.status].label}</Badge>
                          {e.endReason && e.status !== "ACTIVA" && <p className="mt-1 max-w-[220px] truncate text-xs text-muted-foreground" title={e.endReason}>{e.endReason}</p>}
                        </TableCell>
                        <TableCell>
                          {e.status !== "ANULADA" && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="Acciones"><MoreHorizontal className="w-4 h-4" /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem asChild><Link to={`/estudiantes/${e.studentId}`}>Ver estudiante</Link></DropdownMenuItem>
                                {canManage && <DropdownMenuItem onClick={() => setStatusFor(e)}>Cambiar estado…</DropdownMenuItem>}
                                {e.source !== "HISTORICO" && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem className="text-destructive" onClick={() => setVoidFor(e)}>Solicitar anulación…</DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
            {(list.data?.length || 0) >= 500 && <p className="text-xs text-muted-foreground">Se muestran las 500 más recientes. Use los filtros para acotar.</p>}
          </TabsContent>

          {/* Periodos y cursos */}
          <TabsContent value="periodos" className="mt-4 space-y-6">
            <div className="rounded-xl border bg-card">
              <div className="flex items-center justify-between border-b p-4">
                <div>
                  <h2 className="font-semibold flex items-center gap-2"><CalendarRange className="w-4 h-4" />Periodos</h2>
                  <p className="text-sm text-muted-foreground">El periodo que se propone por defecto es el que empieza en los próximos 45 días.</p>
                </div>
                {canManage && <Button size="sm" variant="outline" onClick={() => setNewPeriod(true)}><Plus className="w-4 h-4 mr-1.5" />Nuevo periodo</Button>}
              </div>
              {periods.isLoading ? <div className="p-4"><Skeleton className="h-24" /></div> : (
                <Table>
                  <TableHeader><TableRow><TableHead>Institución</TableHead><TableHead>Periodo</TableHead><TableHead>Fechas</TableHead><TableHead>Matrículas</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {(periods.data || []).map(p => {
                      const total = Object.entries(p.counts).filter(([k]) => k !== "ANULADA").reduce((a, [, n]) => a + n, 0);
                      return (
                        <TableRow key={p.id}>
                          <TableCell>{options?.organizations.find(o => o.id === p.organizationId)?.name || "—"}</TableCell>
                          <TableCell className="font-medium">{p.name} <span className="text-xs text-muted-foreground">({p.type === "ANUAL" ? "anual" : "semestral"})</span></TableCell>
                          <TableCell className="text-sm">{formatDate(p.startDate)} — {formatDate(p.endDate)}</TableCell>
                          <TableCell className="text-sm">{total}{p.counts.ACTIVA ? <span className="text-muted-foreground"> · {p.counts.ACTIVA} activas</span> : null}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </div>

            <div className="rounded-xl border bg-card">
              <div className="border-b p-4">
                <h2 className="font-semibold">Cursos de {org?.name}</h2>
                <p className="text-sm text-muted-foreground">
                  «Semestral» sin número de semestres = el curso dura un semestre (Ciclo V y VI). Con número de semestres = programa técnico: el estudiante sigue en el mismo curso y avanza de semestre. «Matrícula máxima» es lo más que se cobra de matrícula en ese curso; vacío, se cobra lo que diga el plan. Con pensión y meses, se matricula «según el curso» y administración puede descontar del 10 al 50 %.
                  {!canManage && " Solo administración puede cambiarlo."}
                </p>
              </div>
              <Table>
                <TableHeader><TableRow><TableHead>Curso</TableHead><TableHead>Duración</TableHead><TableHead>Semestres</TableHead><TableHead>Matrícula máxima</TableHead><TableHead>Pensión × meses</TableHead><TableHead>Cómo se matricula</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>{org?.classes.map(c => <ClassPeriodRow key={`${c.id}-${c.periodType}-${c.totalSemesters}-${c.enrollmentFee ?? 0}-${c.tuitionAmount ?? 0}-${c.installments ?? 0}`} c={c} canManage={canManage} />)}</TableBody>
              </Table>
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <MatricularDialog open={dialog.open} onOpenChange={v => setDialog(d => ({ ...d, open: v }))} preset={dialog.preset} />
      <StatusDialog e={statusFor} onClose={() => setStatusFor(null)} />
      <NewPeriodDialog open={newPeriod} onOpenChange={setNewPeriod} orgs={options?.organizations || []} />
      <ReasonDialog
        open={!!voidFor}
        onOpenChange={v => !v && setVoidFor(null)}
        title="Solicitar anulación de matrícula"
        description={voidFor ? `${voidFor.number} · ${studentName(voidFor.student)} · ${placementLabel(voidFor)}. Se anulan también sus cobros sin pagar. La aprueba otra persona de administración.` : ""}
        confirmLabel="Enviar solicitud"
        destructive
        minLength={10}
        loading={voidReq.isPending}
        onConfirm={async reason => {
          if (!voidFor) return;
          try {
            await voidReq.mutateAsync({ id: voidFor.id, reason });
            toast({ title: "Solicitud enviada", description: "Queda pendiente en Aprobaciones." });
            setVoidFor(null);
          } catch (e) {
            toast({ title: "No se pudo solicitar", description: (e as Error).message, variant: "destructive" });
          }
        }}
      />
    </MainLayout>
  );
}
