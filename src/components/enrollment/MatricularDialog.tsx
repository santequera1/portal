import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { StudentPicker } from "@/components/finance/StudentPicker";
import { useCreateEnrollment, useEnrollmentOptions, useEnrollmentSuggestion } from "@/hooks/useEnrollments";
import {
  CLOSING_LABEL, DOC_TYPE_LABEL, ENROLLMENT_STATUS, addMonthsISO, ageFromBirth, placementLabel, studentName, todayISO,
  type ClosingStatus, type OrgOption,
} from "@/lib/enrollment";
import { formatCOP, formatDate } from "@/lib/finance";
import type { Student } from "@/types";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, GraduationCap, Info, Loader2, Lightbulb, UserPlus } from "lucide-react";

export interface MatricularPreset {
  studentId?: number | null;
  studentLabel?: string;
  applicationId?: number | null;
  applicationNumber?: string;
  organizationId?: number | null;
  sessionId?: number | null;
  classId?: number | null;
  sectionId?: number | null;
  sedeId?: number | null;
  semester?: number | null;
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  preset?: MatricularPreset;
  onDone?: (r: { studentId: number; number: string | null }) => void;
}

const STEPS = ["Estudiante", "Qué cursa", "Cobros", "Confirmar"];
type PayMode = "course" | "plan" | "custom" | "none";
const DISCOUNTS = [0, 10, 20, 30, 40, 50];

const emptyNew = { name: "", lastName: "", tipoIdentificacion: "TI", numeroIdentificacion: "", dateOfBirth: "", gender: "", phone: "", acudienteNombre: "", acudienteTelefono: "" };

function Money({ id, value, onChange, disabled }: { id: string; value: number; onChange: (n: number) => void; disabled?: boolean }) {
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
      <Input id={id} inputMode="numeric" className="pl-7 font-mono text-right" disabled={disabled}
        value={value ? value.toLocaleString("es-CO") : ""} placeholder="0"
        onChange={e => onChange(Number(e.target.value.replace(/\D/g, "")) || 0)} />
    </div>
  );
}

function Field({ label, htmlFor, children, hint, error }: { label: string; htmlFor?: string; children: React.ReactNode; hint?: string; error?: boolean }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className={`text-xs ${error ? "font-medium text-destructive" : "text-muted-foreground"}`}>{hint}</p>}
    </div>
  );
}

export function MatricularDialog({ open, onOpenChange, preset, onDone }: Props) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { data: options, isLoading } = useEnrollmentOptions(open);
  const create = useCreateEnrollment();

  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [student, setStudent] = useState<Student | null>(null);
  const [newStudent, setNewStudent] = useState(emptyNew);
  const [orgId, setOrgId] = useState<number | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [classId, setClassId] = useState<number | null>(null);
  const [sectionId, setSectionId] = useState<number | null>(null);
  const [sedeId, setSedeId] = useState<number | null>(null);
  const [semester, setSemester] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<ClosingStatus>("APROBADA");
  const [suggestApplied, setSuggestApplied] = useState(false);
  const [payMode, setPayMode] = useState<PayMode>("plan");
  const [planId, setPlanId] = useState<number | null>(null);
  const [feeDiscount, setFeeDiscount] = useState(0);
  const [tuitionDiscount, setTuitionDiscount] = useState(0);
  const [fee, setFee] = useState(0);
  const [tuition, setTuition] = useState(0);
  const [installments, setInstallments] = useState(0);
  const [firstDue, setFirstDue] = useState(todayISO());
  const [tuitionStart, setTuitionStart] = useState(addMonthsISO(todayISO(), 1));
  const [notes, setNotes] = useState("");

  const fromApplication = !!preset?.applicationId;
  const existingId = preset?.studentId ?? student?.id ?? null;

  // Reinicia al abrir
  useEffect(() => {
    if (!open) return;
    setStep(0); setMode("existing"); setStudent(null); setNewStudent(emptyNew); setSuggestApplied(false);
    setOrgId(preset?.organizationId ?? null); setSessionId(preset?.sessionId ?? null);
    setClassId(preset?.classId ?? null); setSectionId(preset?.sectionId ?? null); setSedeId(preset?.sedeId ?? null); setSemester(preset?.semester ?? null);
    setOutcome("APROBADA"); setPayMode("plan"); setPlanId(null); setFeeDiscount(0); setTuitionDiscount(0); setFee(0); setTuition(0); setInstallments(0);
    setFirstDue(todayISO()); setTuitionStart(addMonthsISO(todayISO(), 1)); setNotes("");
    if (preset?.studentId) setStudent({ id: preset.studentId, name: preset.studentLabel || "Estudiante" } as Student);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Institución: la del estudiante elegido
  useEffect(() => {
    if (student?.organizationId && !preset?.organizationId) setOrgId(student.organizationId);
  }, [student?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const org: OrgOption | undefined = options?.organizations.find(o => o.id === orgId);
  useEffect(() => {
    if (org && !sessionId) setSessionId(org.currentSessionId ?? org.sessions[org.sessions.length - 1]?.id ?? null);
  }, [org?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const session = org?.sessions.find(s => s.id === sessionId);
  // La primera mensualidad: al iniciar el periodo si aún no empieza; si ya empezó, un mes después de la matrícula
  const tuitionStartFor = (first: string) => {
    const start = session?.startDate?.slice(0, 10);
    return start && start > first ? start : addMonthsISO(first, 1);
  };
  useEffect(() => { if (session) setTuitionStart(tuitionStartFor(firstDue)); }, [session?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cls = org?.classes.find(c => c.id === classId);
  const { data: sug, isFetching: sugLoading } = useEnrollmentSuggestion(existingId && !fromApplication ? existingId : null, sessionId);

  // La sugerencia se aplica una vez, al llegar al paso 2
  useEffect(() => {
    if (!sug || suggestApplied || step !== 1) return;
    const s = sug.suggestion;
    if (s.classId) { setClassId(s.classId); setSectionId(s.sectionId); setSemester(s.semester); }
    if (s.sedeId) setSedeId(s.sedeId);
    setOutcome(s.previousOutcome);
    setSuggestApplied(true);
  }, [sug, step]); // eslint-disable-line react-hooks/exhaustive-deps

  // Si cambia el curso, el grupo vuelve al primero
  useEffect(() => {
    if (cls && !cls.sections.some(s => s.id === sectionId)) setSectionId(cls.sections[0]?.id ?? null);
    if (cls && !cls.isProgram) setSemester(null);
    if (cls?.isProgram && !semester) setSemester(1);
  }, [classId]); // eslint-disable-line react-hooks/exhaustive-deps

  const plan = options?.plans.find(p => p.id === planId);
  const gradeFee = cls?.enrollmentFee ? Math.round(cls.enrollmentFee) : null;
  useEffect(() => {
    if (payMode !== "plan" || !plan) return;
    setFee(gradeFee ?? Math.round(plan.enrollmentFee));
    setTuition(Math.round(plan.tuitionAmount * (1 - (plan.discountPercent || 0) / 100)));
    setInstallments(plan.installments);
  }, [planId, payMode]); // eslint-disable-line react-hooks/exhaustive-deps
  // Curso con valores completos (Fundisalud): se cobra según el curso, con descuento opcional
  const courseHasValues = gradeFee !== null && !!cls?.tuitionAmount && !!cls?.installments;
  useEffect(() => {
    if (courseHasValues && payMode === "plan" && !planId) setPayMode("course");
    if (!courseHasValues && payMode === "course") setPayMode("plan");
  }, [classId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (payMode === "course" && courseHasValues) {
      setFee(Math.round(gradeFee! * (1 - feeDiscount / 100)));
      setTuition(Math.round(cls!.tuitionAmount! * (1 - tuitionDiscount / 100)));
      setInstallments(cls!.installments!);
      return;
    }
    // El grado manda en la matrícula: se pone su valor al elegirlo
    if (gradeFee !== null && payMode !== "none") setFee(gradeFee);
  }, [classId, payMode, feeDiscount, tuitionDiscount]); // eslint-disable-line react-hooks/exhaustive-deps
  const feeTooHigh = gradeFee !== null && fee > gradeFee;
  const feeTooLow = gradeFee !== null && fee < Math.ceil(gradeFee / 2);
  const gradeTuition = cls?.tuitionAmount && cls?.installments ? Math.round(cls.tuitionAmount) : null;
  const tuitionOut = gradeTuition !== null && installments > 0 && (tuition > gradeTuition || tuition < Math.ceil(gradeTuition / 2));

  const lastActive = sug?.last && sug.last.status === "ACTIVA" ? sug.last : null;
  const age = newStudent.dateOfBirth ? ageFromBirth(newStudent.dateOfBirth) : null;
  const canEditPrices = !!options?.canEditPrices;
  const pricesLocked = (payMode === "plan" || payMode === "course") && !canEditPrices || payMode === "course";
  const total = payMode === "none" ? 0 : fee + tuition * installments;

  const stepValid = [
    fromApplication || (mode === "existing" ? !!student : newStudent.name.trim().length >= 2 && newStudent.lastName.trim().length >= 2 && !!newStudent.gender && (age === null || age >= 18 || !!newStudent.acudienteNombre.trim())),
    !!orgId && !!sessionId && !!classId && !!sectionId && (!cls?.isProgram || !!semester),
    payMode === "none" || (payMode === "plan" ? !!planId : true) && (installments === 0 || tuition > 0) && !!firstDue && !feeTooHigh && !feeTooLow && !tuitionOut,
    true,
  ];

  const preview = useMemo(() => {
    if (payMode === "none") return [];
    const rows: Array<{ label: string; due: string; amount: number }> = [];
    if (fee > 0) rows.push({ label: "Matrícula", due: firstDue, amount: fee });
    for (let i = 1; i <= installments; i++) rows.push({ label: `Mensualidad ${i} de ${installments}`, due: addMonthsISO(tuitionStart, i - 1), amount: tuition });
    return rows;
  }, [payMode, fee, tuition, installments, firstDue, tuitionStart]);

  const submit = async () => {
    try {
      const r = await create.mutateAsync({
        studentId: fromApplication ? preset?.studentId ?? null : mode === "existing" ? student?.id : null,
        applicationId: preset?.applicationId ?? null,
        newStudent: !fromApplication && mode === "new" ? { ...newStudent, responsableTipo: newStudent.acudienteNombre ? "ACUDIENTE" : undefined } : null,
        academicSessionId: sessionId!, classId: classId!, sectionId: sectionId!, sedeId, semester: cls?.isProgram ? semester : null,
        previousOutcome: outcome,
        payment: payMode === "none" ? null : { paymentPlanId: payMode === "plan" ? planId : null, enrollmentFee: fee, tuitionAmount: tuition, installments, firstDueDate: firstDue, tuitionStartDate: tuitionStart },
        notes: notes.trim() || null,
      });
      toast({ title: `Matrícula ${r.enrollment.number} creada`, description: r.feesCreated ? `${r.feesCreated} cobros generados.` : "Sin cobros generados." });
      onOpenChange(false);
      onDone?.({ studentId: r.studentId, number: r.enrollment.number });
      if (r.createdStudent) navigate(`/estudiantes/${r.studentId}`);
    } catch (e) {
      toast({ title: "No se pudo matricular", description: (e as Error).message, variant: "destructive" });
    }
  };

  const who = fromApplication ? preset?.studentLabel : mode === "existing" ? studentName(student) : `${newStudent.name} ${newStudent.lastName}`.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[760px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><GraduationCap className="w-5 h-5 text-primary" /> Matricular</DialogTitle>
          <DialogDescription>
            {fromApplication ? `Desde la solicitud ${preset?.applicationNumber || ""}.` : "Una matrícula por periodo: queda el historial de lo que cursa cada año o semestre."}
          </DialogDescription>
        </DialogHeader>

        {/* Pasos */}
        <ol className="grid grid-cols-4 gap-2 text-xs">
          {STEPS.map((s, i) => (
            <li key={s} className={`rounded-md border px-2 py-1.5 text-center ${i === step ? "border-primary bg-primary/5 font-semibold text-primary" : i < step ? "border-success/30 bg-success/5 text-success" : "text-muted-foreground"}`}>
              {i < step ? <CheckCircle2 className="inline w-3.5 h-3.5 mr-1" /> : <span className="mr-1">{i + 1}.</span>}{s}
            </li>
          ))}
        </ol>

        {isLoading || !options ? (
          <div className="py-12 text-center text-muted-foreground"><Loader2 className="w-6 h-6 mx-auto animate-spin" /></div>
        ) : (
          <div className="space-y-4 py-2">
            {/* PASO 1 */}
            {step === 0 && (fromApplication ? (
              <div className="rounded-lg border bg-muted/30 p-4">
                <p className="font-semibold">{preset?.studentLabel}</p>
                <p className="text-sm text-muted-foreground">
                  {preset?.studentId ? "Ya es estudiante: se matricula con su ficha actual." : "Se crea la ficha del estudiante con los datos de la solicitud."}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <Tabs value={mode} onValueChange={v => setMode(v as "existing" | "new")}>
                  <TabsList className="grid grid-cols-2 w-full sm:w-[420px]">
                    <TabsTrigger value="existing">Ya es estudiante</TabsTrigger>
                    <TabsTrigger value="new"><UserPlus className="w-4 h-4 mr-1.5" />Estudiante nuevo</TabsTrigger>
                  </TabsList>
                </Tabs>
                {mode === "existing" ? (
                  <Field label="Buscar estudiante" hint="Por nombre, documento o número de estudiante.">
                    <StudentPicker value={student} onChange={setStudent} autoFocus />
                  </Field>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Nombres" htmlFor="ns-name"><Input id="ns-name" value={newStudent.name} onChange={e => setNewStudent({ ...newStudent, name: e.target.value })} /></Field>
                    <Field label="Apellidos" htmlFor="ns-last"><Input id="ns-last" value={newStudent.lastName} onChange={e => setNewStudent({ ...newStudent, lastName: e.target.value })} /></Field>
                    <Field label="Tipo de documento">
                      <Select value={newStudent.tipoIdentificacion} onValueChange={v => setNewStudent({ ...newStudent, tipoIdentificacion: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{Object.entries(DOC_TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                      </Select>
                    </Field>
                    <Field label="Número de documento" htmlFor="ns-doc"><Input id="ns-doc" inputMode="numeric" value={newStudent.numeroIdentificacion} onChange={e => setNewStudent({ ...newStudent, numeroIdentificacion: e.target.value.replace(/[^\w-]/g, "") })} /></Field>
                    <Field label="Fecha de nacimiento" htmlFor="ns-birth" hint={age !== null ? `${age} años${age < 18 ? " · menor de edad" : ""}` : undefined}>
                      <Input id="ns-birth" type="date" value={newStudent.dateOfBirth} onChange={e => setNewStudent({ ...newStudent, dateOfBirth: e.target.value })} />
                    </Field>
                    <Field label="Sexo">
                      <Select value={newStudent.gender} onValueChange={v => setNewStudent({ ...newStudent, gender: v })}>
                        <SelectTrigger><SelectValue placeholder="Elegir" /></SelectTrigger>
                        <SelectContent><SelectItem value="Femenino">Femenino</SelectItem><SelectItem value="Masculino">Masculino</SelectItem></SelectContent>
                      </Select>
                    </Field>
                    <Field label="Teléfono" htmlFor="ns-phone"><Input id="ns-phone" inputMode="tel" value={newStudent.phone} onChange={e => setNewStudent({ ...newStudent, phone: e.target.value })} /></Field>
                    {age !== null && age < 18 && (
                      <>
                        <Field label="Acudiente (nombre completo)" htmlFor="ns-acu"><Input id="ns-acu" value={newStudent.acudienteNombre} onChange={e => setNewStudent({ ...newStudent, acudienteNombre: e.target.value })} /></Field>
                        <Field label="Teléfono del acudiente" htmlFor="ns-acut"><Input id="ns-acut" inputMode="tel" value={newStudent.acudienteTelefono} onChange={e => setNewStudent({ ...newStudent, acudienteTelefono: e.target.value })} /></Field>
                      </>
                    )}
                    <p className="sm:col-span-2 text-xs text-muted-foreground">El resto de la hoja de vida (EPS, dirección, padres) se completa después en la ficha del estudiante.</p>
                  </div>
                )}
              </div>
            ))}

            {/* PASO 2 */}
            {step === 1 && (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Institución">
                    <Select value={orgId ? String(orgId) : ""} disabled={fromApplication} onValueChange={v => { setOrgId(Number(v)); setSessionId(null); setClassId(null); setSedeId(null); }}>
                      <SelectTrigger><SelectValue placeholder="Elegir" /></SelectTrigger>
                      <SelectContent>{options.organizations.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  <Field label="Periodo" hint={session ? `${session.type === "ANUAL" ? "Anual" : "Semestral"} · ${formatDate(session.startDate)} a ${formatDate(session.endDate)}` : undefined}>
                    <Select value={sessionId ? String(sessionId) : ""} disabled={!org} onValueChange={v => { setSessionId(Number(v)); setSuggestApplied(false); }}>
                      <SelectTrigger><SelectValue placeholder="Elegir" /></SelectTrigger>
                      <SelectContent>{org?.sessions.map(s => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                </div>

                {sugLoading && <p className="text-sm text-muted-foreground"><Loader2 className="inline w-4 h-4 mr-1 animate-spin" />Revisando su historial…</p>}
                {sug?.suggestion.note && (
                  <div className="flex gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                    <Lightbulb className="w-4 h-4 mt-0.5 shrink-0 text-primary" />
                    <div>
                      <p>{sug.suggestion.note}</p>
                      {sug.last && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Última matrícula: {sug.last.number || "2026 (histórica)"} · {placementLabel(sug.last)} · {sug.last.session?.name} ·{" "}
                          <Badge variant="outline" className={ENROLLMENT_STATUS[sug.last.status].className}>{ENROLLMENT_STATUS[sug.last.status].label}</Badge>
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Grado o programa">
                    <Select value={classId ? String(classId) : ""} disabled={!org} onValueChange={v => setClassId(Number(v))}>
                      <SelectTrigger><SelectValue placeholder="Elegir" /></SelectTrigger>
                      <SelectContent>{org?.classes.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  {cls?.isProgram ? (
                    <Field label="Semestre" hint={cls.totalSemesters ? `El programa tiene ${cls.totalSemesters} semestres.` : undefined}>
                      <Select value={semester ? String(semester) : ""} onValueChange={v => setSemester(Number(v))}>
                        <SelectTrigger><SelectValue placeholder="Elegir" /></SelectTrigger>
                        <SelectContent>{Array.from({ length: cls.totalSemesters || 6 }, (_, i) => <SelectItem key={i + 1} value={String(i + 1)}>Semestre {i + 1}</SelectItem>)}</SelectContent>
                      </Select>
                    </Field>
                  ) : <div className="hidden sm:block" />}
                  <Field label="Grupo">
                    <Select value={sectionId ? String(sectionId) : ""} disabled={!cls} onValueChange={v => setSectionId(Number(v))}>
                      <SelectTrigger><SelectValue placeholder="Elegir" /></SelectTrigger>
                      <SelectContent>{cls?.sections.map(s => <SelectItem key={s.id} value={String(s.id)}>Grupo {s.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                  <Field label="Sede">
                    <Select value={sedeId ? String(sedeId) : "none"} disabled={!org} onValueChange={v => setSedeId(v === "none" ? null : Number(v))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Sin sede</SelectItem>
                        {org?.sedes.map(s => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>

                {cls && cls.periodType === "SEMESTRAL" && !cls.isProgram && (
                  <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">
                    <Info className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
                    <p>{cls.name} dura un semestre. Al pasar al siguiente ciclo (julio o noviembre) se hace una matrícula nueva con su propio cobro.</p>
                  </div>
                )}

                {lastActive && (
                  <Field label={`¿Cómo terminó ${lastActive.number || "su matrícula de " + (lastActive.session?.name || "antes")} (${lastActive.class?.name})?`} hint="Esa matrícula se cierra al crear la nueva.">
                    <Select value={outcome} onValueChange={v => setOutcome(v as ClosingStatus)}>
                      <SelectTrigger className="sm:w-[320px]"><SelectValue /></SelectTrigger>
                      <SelectContent>{(Object.keys(CLOSING_LABEL) as ClosingStatus[]).map(k => <SelectItem key={k} value={k}>{CLOSING_LABEL[k]}</SelectItem>)}</SelectContent>
                    </Select>
                  </Field>
                )}
              </div>
            )}

            {/* PASO 3 */}
            {step === 2 && (
              <div className="space-y-4">
                <Tabs value={payMode} onValueChange={v => setPayMode(v as PayMode)}>
                  <TabsList className={`grid w-full ${["grid-cols-2", "grid-cols-3", "grid-cols-4"][(canEditPrices ? 1 : 0) + (courseHasValues ? 1 : 0)]}`}>
                    {courseHasValues && <TabsTrigger value="course">Según el curso</TabsTrigger>}
                    <TabsTrigger value="plan">Según un plan</TabsTrigger>
                    {canEditPrices && <TabsTrigger value="custom">Valores propios</TabsTrigger>}
                    <TabsTrigger value="none">Sin cobros por ahora</TabsTrigger>
                  </TabsList>
                </Tabs>
                {payMode === "none" ? (
                  <p className="text-sm text-muted-foreground">La matrícula se crea sin cuotas. Los cobros se pueden agregar después en la ficha del estudiante (Finanzas).</p>
                ) : (
                  <>
                    {payMode === "course" && (
                      <div className="space-y-3">
                        <p className="text-sm text-muted-foreground">
                          {cls?.name}: matrícula {formatCOP(gradeFee!)} y pensión de {formatCOP(cls!.tuitionAmount!)} × {cls!.installments} meses.
                          {!canEditPrices && " Para un descuento, pídalo a administración o contabilidad."}
                        </p>
                        {canEditPrices && (
                          <div className="grid gap-3 sm:grid-cols-2">
                            {([["Descuento en matrícula", feeDiscount, setFeeDiscount], ["Descuento en pensión", tuitionDiscount, setTuitionDiscount]] as const).map(([label, value, set]) => (
                              <Field key={label} label={label} hint={label.endsWith("pensión") ? "Se aplica a todas las pensiones del periodo. Media beca = 50 %." : undefined}>
                                <Select value={String(value)} onValueChange={v => set(Number(v))}>
                                  <SelectTrigger><SelectValue /></SelectTrigger>
                                  <SelectContent>{DISCOUNTS.map(d => <SelectItem key={d} value={String(d)}>{d ? `${d} %` : "Sin descuento"}</SelectItem>)}</SelectContent>
                                </Select>
                              </Field>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {payMode === "plan" && (
                      <Field label="Plan de pago" hint={!canEditPrices ? "Los valores salen del plan. Para un valor distinto, pídalo a administración o contabilidad." : undefined}>
                        <Select value={planId ? String(planId) : ""} onValueChange={v => setPlanId(Number(v))}>
                          <SelectTrigger><SelectValue placeholder={options.plans.length ? "Elegir plan" : "No hay planes creados"} /></SelectTrigger>
                          <SelectContent>{options.plans.map(p => <SelectItem key={p.id} value={String(p.id)}>{p.name} · matrícula {formatCOP(p.enrollmentFee)} · {p.installments} × {formatCOP(p.tuitionAmount)}</SelectItem>)}</SelectContent>
                        </Select>
                      </Field>
                    )}
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="Matrícula" htmlFor="p-fee" hint={gradeFee !== null ? (feeTooLow ? `El descuento llega hasta el 50 %: mínimo ${formatCOP(Math.ceil(gradeFee / 2))}` : `${feeTooHigh ? "Supera el" : "Valor"} máximo de ${cls?.name}: ${formatCOP(gradeFee)}`) : undefined} error={feeTooHigh || feeTooLow}>
                        <Money id="p-fee" value={fee} onChange={setFee} disabled={pricesLocked || (gradeFee !== null && !canEditPrices)} />
                      </Field>
                      <Field label="Pensión mensual" htmlFor="p-tui" hint={gradeTuition !== null && payMode === "custom" ? `Entre ${formatCOP(Math.ceil(gradeTuition / 2))} y ${formatCOP(gradeTuition)}` : undefined} error={tuitionOut}><Money id="p-tui" value={tuition} onChange={setTuition} disabled={pricesLocked} /></Field>
                      <Field label="Número de mensualidades" htmlFor="p-n">
                        <Input id="p-n" type="number" min={0} max={24} value={installments} disabled={pricesLocked} onChange={e => setInstallments(Math.max(0, Math.min(24, Number(e.target.value) || 0)))} />
                      </Field>
                      <Field label="Vence la matrícula" htmlFor="p-d1"><Input id="p-d1" type="date" value={firstDue} onChange={e => { setFirstDue(e.target.value); if (e.target.value) setTuitionStart(tuitionStartFor(e.target.value)); }} /></Field>
                      <Field label="Vence la 1ª mensualidad" htmlFor="p-d2"><Input id="p-d2" type="date" value={tuitionStart} onChange={e => setTuitionStart(e.target.value)} /></Field>
                      <div className="rounded-lg bg-muted/50 p-3 text-sm">
                        <p className="text-muted-foreground">Total del periodo</p>
                        <p className="text-lg font-semibold font-mono">{formatCOP(total)}</p>
                      </div>
                    </div>
                    {preview.length > 0 && (
                      <div className="rounded-lg border text-sm">
                        {preview.slice(0, 4).map(r => (
                          <div key={r.label} className="flex justify-between border-b px-3 py-1.5 last:border-b-0">
                            <span>{r.label}</span><span className="text-muted-foreground">{formatDate(r.due)}</span><span className="font-mono">{formatCOP(r.amount)}</span>
                          </div>
                        ))}
                        {preview.length > 4 && <div className="px-3 py-1.5 text-muted-foreground">… y {preview.length - 4} cuotas más, una por mes, hasta el {formatDate(preview[preview.length - 1].due)}</div>}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* PASO 4 */}
            {step === 3 && (
              <div className="space-y-3">
                <dl className="grid gap-x-6 gap-y-2 rounded-lg border p-4 text-sm sm:grid-cols-[180px_1fr]">
                  <dt className="text-muted-foreground">Estudiante</dt><dd className="font-medium">{who}{!fromApplication && mode === "new" && <Badge variant="outline" className="ml-2">nuevo</Badge>}</dd>
                  <dt className="text-muted-foreground">Institución y periodo</dt><dd>{org?.name} · {session?.name}</dd>
                  <dt className="text-muted-foreground">Cursa</dt><dd>{cls?.name}{cls?.isProgram ? ` · semestre ${semester}` : ""} · grupo {cls?.sections.find(s => s.id === sectionId)?.name}{sedeId ? ` · ${org?.sedes.find(s => s.id === sedeId)?.name}` : ""}</dd>
                  {lastActive && <><dt className="text-muted-foreground">Matrícula anterior</dt><dd>{lastActive.number || lastActive.session?.name} queda como «{CLOSING_LABEL[outcome].split(" (")[0].toLowerCase()}»</dd></>}
                  <dt className="text-muted-foreground">Cobros</dt>
                  <dd>{payMode === "none" ? "Ninguno por ahora" : `${fee ? `Matrícula ${formatCOP(fee)}` : "Sin matrícula"}${installments ? ` + ${installments} mensualidades de ${formatCOP(tuition)}` : ""} = ${formatCOP(total)}`}</dd>
                </dl>
                <Field label="Observaciones (opcional)" htmlFor="m-notes"><Textarea id="m-notes" rows={2} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} /></Field>
                <p className="flex gap-2 text-xs text-muted-foreground"><AlertTriangle className="w-4 h-4 shrink-0" />La matrícula queda en la bitácora. Si se hizo por error, se anula con una solicitud que aprueba otra persona.</p>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={() => (step ? setStep(step - 1) : onOpenChange(false))}>
            <ArrowLeft className="w-4 h-4 mr-1" />{step ? "Atrás" : "Cancelar"}
          </Button>
          {step < 3 ? (
            <Button onClick={() => setStep(step + 1)} disabled={!stepValid[step]}>Siguiente<ArrowRight className="w-4 h-4 ml-1" /></Button>
          ) : (
            <Button onClick={submit} disabled={create.isPending} className="bg-success hover:bg-success/90 text-white">
              {create.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}Matricular
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
