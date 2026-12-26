/**
 * Inscripción en línea (página pública, sin sesión).
 * El aspirante llena sus datos, acepta la autorización de datos, recibe un número y un código,
 * y con ellos sube sus documentos y consulta el estado. No usa el cliente `api` (redirige a /login).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Clock, Copy, FileText, KeyRound, Loader2, Search, Send, Trash2, Upload, XCircle,
} from "lucide-react";
import { DOC_TYPE_LABEL, RELATIONSHIP_LABEL, ageFromBirth, compressImage } from "@/lib/enrollment";
import { formatDate } from "@/lib/finance";

const BLUE = "#1565C0";
const BLUE_LIGHT = "#1E88E5";
const YELLOW = "#F9A825";
const MAX_MB = 8;
const ACCESS_KEY = "inscripcion_acceso";

// ------------------------------------------------------------------ Tipos y API

interface PublicClass { id: number; name: string; category: string; periodType: string; totalSemesters: number | null }
interface PublicOrg {
  id: number; name: string; code: string;
  sedes: Array<{ id: number; name: string; address?: string | null }>;
  classes: PublicClass[];
  sessions: Array<{ id: number; name: string; type: string; startDate: string; endDate: string }>;
  requirements: Array<{ code: string; name: string; description: string | null; required: boolean; appliesTo: string }>;
  legal: { id: number; version: string; title: string; text: string };
}
interface ApplicantView {
  number: string; status: string; statusLabel: string; organization: string; className?: string; sede: string | null; semester: number | null;
  student: string; isMinor: boolean; createdAt: string; submittedAt: string | null; correctionNote: string | null; decisionReason: string | null;
  requirements: Array<{
    code: string; name: string; description: string | null; required: boolean;
    document: { id: number; status: string; fileName: string; version: number; uploadedAt: string; rejection: string | null; rejectionNote: string | null } | null;
  }>;
  editable: boolean; canSubmit: boolean; missing: string[];
}
interface Access { number: string; code: string }

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/public${path}`, { ...init, headers: { Accept: "application/json", ...(init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || (res.status === 429 ? "Demasiados intentos. Espere unos minutos." : "No fue posible completar la operación. Intente de nuevo."));
  return body as T;
}
const post = <T,>(path: string, data: unknown) => call<T>(path, { method: "POST", body: JSON.stringify(data) });

const isProgram = (c?: PublicClass) => !!c && (c.category === "TECNICA" || (c.totalSemesters || 0) > 0);
const defaultSession = (o?: PublicOrg) => {
  if (!o?.sessions.length) return null;
  const horizon = Date.now() + 45 * 86_400_000;
  const started = o.sessions.filter(s => new Date(s.startDate).getTime() <= horizon);
  return (started[started.length - 1] || o.sessions[0]).id;
};
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Ocurrió un error");

// ------------------------------------------------------------------ Piezas de pantalla

function BrandHeader({ subtitle }: { subtitle: string }) {
  return (
    <header className="text-white" style={{ background: `linear-gradient(135deg, ${BLUE}, ${BLUE_LIGHT})` }}>
      <div className="mx-auto max-w-xl px-4 pt-6 pb-10 sm:pt-8">
        <img src="/logo-horizontal.png" alt="Logo de la institución" className="h-9 sm:h-11 w-auto" />
        <h1 className="mt-5 text-xl sm:text-2xl font-bold tracking-tight">Inscripción en línea</h1>
        <p className="mt-1 text-sm text-blue-100">{subtitle}</p>
      </div>
      <div className="h-1.5" style={{ background: YELLOW }} />
    </header>
  );
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border bg-card p-5 sm:p-6 shadow-lg ${className}`}>{children}</div>;
}

function F({ label, htmlFor, children, hint, optional }: { label: string; htmlFor?: string; children: ReactNode; hint?: string; optional?: boolean }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-sm">{label}{optional && <span className="font-normal text-muted-foreground"> (opcional)</span>}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Steps({ step }: { step: number }) {
  const labels = ["Programa", "Datos", "Autorización", "Documentos"];
  return (
    <ol className="mb-4 grid grid-cols-4 gap-1.5 text-[11px] sm:text-xs">
      {labels.map((l, i) => (
        <li key={l} className={`rounded-md px-1 py-1.5 text-center font-medium ${i === step ? "bg-primary text-primary-foreground" : i < step ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}>
          {i + 1}. {l}
        </li>
      ))}
    </ol>
  );
}

function ErrorBox({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return <p role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{msg}</p>;
}

const DOC_STATE: Record<string, { label: string; cls: string; icon: React.ElementType }> = {
  PENDIENTE: { label: "Falta subirlo", cls: "text-muted-foreground", icon: Upload },
  EN_REVISION: { label: "Recibido, en revisión", cls: "text-warning", icon: Clock },
  APROBADO: { label: "Aprobado", cls: "text-success", icon: CheckCircle2 },
  RECHAZADO: { label: "Rechazado: súbalo de nuevo", cls: "text-destructive", icon: XCircle },
};

// ------------------------------------------------------------------ Formulario de inscripción

const emptyForm = {
  firstName: "", lastName: "", docType: "TI", docNumber: "", birthDate: "", gender: "", phone: "", email: "", address: "", birthPlace: "", eps: "",
  gName: "", gDocType: "CC", gDoc: "", gPhone: "", gEmail: "", gRel: "MADRE",
};

function NewApplication({ orgs, onCreated }: { orgs: PublicOrg[]; onCreated: (a: Access) => void }) {
  const [step, setStep] = useState(0);
  const [orgId, setOrgId] = useState<number | null>(orgs.length === 1 ? orgs[0].id : null);
  const [classId, setClassId] = useState<number | null>(null);
  const [semester, setSemester] = useState<number | null>(null);
  const [sedeId, setSedeId] = useState<number | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [f, setF] = useState(emptyForm);
  const [accepted, setAccepted] = useState(false);
  const [signName, setSignName] = useState("");
  const [signDoc, setSignDoc] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const org = orgs.find(o => o.id === orgId);
  const cls = org?.classes.find(c => c.id === classId);
  useEffect(() => { setSessionId(defaultSession(org)); setClassId(null); setSedeId(org?.sedes.length === 1 ? org.sedes[0].id : null); }, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSemester(isProgram(cls) ? 1 : null); }, [classId]); // eslint-disable-line react-hooks/exhaustive-deps

  const age = f.birthDate ? ageFromBirth(f.birthDate) : null;
  const minor = age !== null && age < 18;
  const set = (k: keyof typeof emptyForm) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const docOk = (v: string) => /^[A-Za-z0-9-]{4,20}$/.test(v.trim());
  const phoneOk = (v: string) => /^[0-9 +()-]{7,20}$/.test(v.trim());

  // Quien firma: el acudiente si es menor, el estudiante si es mayor
  useEffect(() => {
    if (step !== 2) return;
    setSignName(minor ? f.gName : `${f.firstName} ${f.lastName}`.trim());
    setSignDoc(minor ? f.gDoc : f.docNumber);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const valid = [
    !!org && !!cls && (!isProgram(cls) || !!semester) && (org.sedes.length === 0 || !!sedeId),
    f.firstName.trim().length >= 2 && f.lastName.trim().length >= 2 && docOk(f.docNumber) && !!f.birthDate && age !== null && age >= 3 && age < 100 && !!f.gender && phoneOk(f.phone)
      && (!minor || (f.gName.trim().length >= 5 && docOk(f.gDoc) && phoneOk(f.gPhone))),
    accepted && signName.trim().length >= 5 && docOk(signDoc),
  ];
  const go = (n: number) => { setError(null); setStep(n); topRef.current?.scrollIntoView({ behavior: "smooth" }); };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!org || !cls) return;
    setBusy(true); setError(null);
    try {
      const r = await post<Access>("/inscripcion", {
        organizationId: org.id, classId: cls.id, sedeId, academicSessionId: sessionId, semester,
        firstName: f.firstName, lastName: f.lastName, docType: f.docType, docNumber: f.docNumber.trim(), birthDate: f.birthDate, gender: f.gender,
        phone: f.phone, email: f.email || null, address: f.address || null, birthPlace: f.birthPlace || null, eps: f.eps || null,
        guardian: minor ? { name: f.gName, docType: f.gDocType, docNumber: f.gDoc.trim(), phone: f.gPhone, email: f.gEmail || null, relationship: f.gRel } : null,
        acceptance: { accepted: true, legalVersionId: org.legal.id, name: signName, docNumber: signDoc.trim() },
        website,
      });
      onCreated(r);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={topRef}>
      <Steps step={step} />
      <Card>
        <form onSubmit={submit} className="space-y-4">
          {step === 0 && (
            <>
              <h2 className="text-lg font-semibold">¿Qué quiere estudiar?</h2>
              {orgs.length > 1 && (
                <F label="Institución">
                  <Select value={orgId ? String(orgId) : ""} onValueChange={v => setOrgId(Number(v))}>
                    <SelectTrigger><SelectValue placeholder="Elija la institución" /></SelectTrigger>
                    <SelectContent>{orgs.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}</SelectContent>
                  </Select>
                </F>
              )}
              {org && (
                <>
                  <F label={org.classes.some(isProgram) ? "Programa o grado" : "Grado"}>
                    <Select value={classId ? String(classId) : ""} onValueChange={v => setClassId(Number(v))}>
                      <SelectTrigger><SelectValue placeholder="Elija" /></SelectTrigger>
                      <SelectContent>{org.classes.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </F>
                  {isProgram(cls) && (
                    <F label="Semestre al que ingresa" hint="Si viene de otra institución con semestres aprobados, la sede lo confirma con sus certificados.">
                      <Select value={semester ? String(semester) : ""} onValueChange={v => setSemester(Number(v))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{Array.from({ length: cls?.totalSemesters || 4 }, (_, i) => <SelectItem key={i + 1} value={String(i + 1)}>Semestre {i + 1}</SelectItem>)}</SelectContent>
                      </Select>
                    </F>
                  )}
                  {org.sedes.length > 0 && (
                    <F label="Sede">
                      <Select value={sedeId ? String(sedeId) : ""} onValueChange={v => setSedeId(Number(v))}>
                        <SelectTrigger><SelectValue placeholder="Elija la sede" /></SelectTrigger>
                        <SelectContent>{org.sedes.map(s => <SelectItem key={s.id} value={String(s.id)}>{s.name}{s.address ? ` — ${s.address}` : ""}</SelectItem>)}</SelectContent>
                      </Select>
                    </F>
                  )}
                  {org.sessions.length > 1 && (
                    <F label="Periodo">
                      <Select value={sessionId ? String(sessionId) : ""} onValueChange={v => setSessionId(Number(v))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{org.sessions.map(s => <SelectItem key={s.id} value={String(s.id)}>{s.name} (desde {formatDate(s.startDate)})</SelectItem>)}</SelectContent>
                      </Select>
                    </F>
                  )}
                  <div className="rounded-lg bg-muted/50 p-3 text-sm">
                    <p className="font-medium">Tenga a mano, en foto o PDF:</p>
                    <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                      {org.requirements.filter(r => r.appliesTo === "ALL" || r.appliesTo === (minor ? "MINOR" : "ADULT") || !f.birthDate).map(r => (
                        <li key={r.code}>{r.name}{!r.required && " (opcional)"}{r.appliesTo === "MINOR" && !f.birthDate ? " — si es menor de edad" : ""}{r.appliesTo === "ADULT" && !f.birthDate ? " — si es mayor de edad" : ""}</li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </>
          )}

          {step === 1 && (
            <>
              <h2 className="text-lg font-semibold">Datos del estudiante</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <F label="Nombres" htmlFor="i-fn"><Input id="i-fn" autoComplete="given-name" value={f.firstName} onChange={set("firstName")} /></F>
                <F label="Apellidos" htmlFor="i-ln"><Input id="i-ln" autoComplete="family-name" value={f.lastName} onChange={set("lastName")} /></F>
                <F label="Tipo de documento">
                  <Select value={f.docType} onValueChange={v => setF({ ...f, docType: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(DOC_TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </F>
                <F label="Número de documento" htmlFor="i-doc" hint="Sin puntos ni espacios"><Input id="i-doc" inputMode="numeric" value={f.docNumber} onChange={e => setF({ ...f, docNumber: e.target.value.replace(/[^\w-]/g, "") })} /></F>
                <F label="Fecha de nacimiento" htmlFor="i-birth" hint={age !== null ? `${age} años${minor ? " — se piden los datos del acudiente" : ""}` : undefined}>
                  <Input id="i-birth" type="date" value={f.birthDate} max={new Date().toISOString().slice(0, 10)} onChange={set("birthDate")} />
                </F>
                <F label="Sexo">
                  <Select value={f.gender} onValueChange={v => setF({ ...f, gender: v })}>
                    <SelectTrigger><SelectValue placeholder="Elija" /></SelectTrigger>
                    <SelectContent><SelectItem value="Femenino">Femenino</SelectItem><SelectItem value="Masculino">Masculino</SelectItem></SelectContent>
                  </Select>
                </F>
                <F label="Celular" htmlFor="i-phone"><Input id="i-phone" type="tel" autoComplete="tel" inputMode="tel" value={f.phone} onChange={set("phone")} /></F>
                <F label="Correo" htmlFor="i-mail" optional><Input id="i-mail" type="email" autoComplete="email" value={f.email} onChange={set("email")} /></F>
                <F label="Dirección" htmlFor="i-addr" optional><Input id="i-addr" autoComplete="street-address" value={f.address} onChange={set("address")} /></F>
                <F label="Lugar de nacimiento" htmlFor="i-bp" optional><Input id="i-bp" value={f.birthPlace} onChange={set("birthPlace")} /></F>
                <F label="EPS" htmlFor="i-eps" optional><Input id="i-eps" value={f.eps} onChange={set("eps")} /></F>
              </div>
              {minor && (
                <div className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
                  <h3 className="font-semibold">Acudiente (mayor de edad responsable)</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <F label="Nombre completo" htmlFor="g-name"><Input id="g-name" value={f.gName} onChange={set("gName")} /></F>
                    <F label="Parentesco">
                      <Select value={f.gRel} onValueChange={v => setF({ ...f, gRel: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{Object.entries(RELATIONSHIP_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                      </Select>
                    </F>
                    <F label="Tipo de documento">
                      <Select value={f.gDocType} onValueChange={v => setF({ ...f, gDocType: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{["CC", "CE", "PPT", "PAS"].map(k => <SelectItem key={k} value={k}>{DOC_TYPE_LABEL[k]}</SelectItem>)}</SelectContent>
                      </Select>
                    </F>
                    <F label="Número de documento" htmlFor="g-doc"><Input id="g-doc" inputMode="numeric" value={f.gDoc} onChange={e => setF({ ...f, gDoc: e.target.value.replace(/[^\w-]/g, "") })} /></F>
                    <F label="Celular" htmlFor="g-phone"><Input id="g-phone" type="tel" inputMode="tel" value={f.gPhone} onChange={set("gPhone")} /></F>
                    <F label="Correo" htmlFor="g-mail" optional><Input id="g-mail" type="email" value={f.gEmail} onChange={set("gEmail")} /></F>
                  </div>
                </div>
              )}
            </>
          )}

          {step === 2 && org && (
            <>
              <h2 className="text-lg font-semibold">{org.legal.title}</h2>
              <div className="max-h-[45vh] overflow-y-auto whitespace-pre-line rounded-lg border bg-muted/30 p-3 text-sm leading-relaxed" tabIndex={0}>{org.legal.text}</div>
              <p className="text-xs text-muted-foreground">Versión {org.legal.version}. {minor ? "Como el estudiante es menor de edad, autoriza su acudiente." : ""}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <F label="Nombre de quien autoriza" htmlFor="s-name"><Input id="s-name" value={signName} onChange={e => setSignName(e.target.value)} /></F>
                <F label="Su número de documento" htmlFor="s-doc"><Input id="s-doc" inputMode="numeric" value={signDoc} onChange={e => setSignDoc(e.target.value.replace(/[^\w-]/g, ""))} /></F>
              </div>
              <label className="flex items-start gap-3 rounded-lg border p-3 cursor-pointer">
                <Checkbox checked={accepted} onCheckedChange={v => setAccepted(v === true)} className="mt-0.5" />
                <span className="text-sm">He leído y acepto la autorización para el tratamiento de los datos personales{minor ? " del menor y los míos como acudiente" : ""}.</span>
              </label>
              {/* Casilla trampa para robots: oculta para las personas */}
              <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
                <label>Sitio web<input tabIndex={-1} autoComplete="off" value={website} onChange={e => setWebsite(e.target.value)} /></label>
              </div>
            </>
          )}

          <ErrorBox msg={error} />

          <div className="flex justify-between gap-3 pt-2">
            {step > 0 ? <Button type="button" variant="ghost" onClick={() => go(step - 1)}><ArrowLeft className="w-4 h-4 mr-1" />Atrás</Button> : <span />}
            {step < 2 ? (
              <Button type="button" onClick={() => go(step + 1)} disabled={!valid[step]}>Siguiente<ArrowRight className="w-4 h-4 ml-1" /></Button>
            ) : (
              <Button type="submit" disabled={!valid[2] || busy}>{busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}Crear solicitud</Button>
            )}
          </div>
        </form>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ Número y código

function AccessCard({ access, fresh }: { access: Access; fresh: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(`Solicitud: ${access.number}\nCódigo: ${access.code}`); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* */ }
  };
  return (
    <Card className={fresh ? "border-2" : ""}>
      <div className="flex items-start gap-3">
        <KeyRound className="w-6 h-6 shrink-0" style={{ color: YELLOW }} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{fresh ? "Guarde estos datos: son su llave" : "Su solicitud"}</p>
          {fresh && <p className="text-sm text-muted-foreground">Con el número y el código consulta el estado y sube documentos desde cualquier celular. Tómeles una foto o cópielos. La institución no puede recuperar el código.</p>}
          <dl className="mt-3 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-muted p-3"><dt className="text-xs text-muted-foreground">Número</dt><dd className="font-mono font-bold text-base sm:text-lg break-all">{access.number}</dd></div>
            <div className="rounded-lg bg-muted p-3"><dt className="text-xs text-muted-foreground">Código</dt><dd className="font-mono font-bold text-base sm:text-lg tracking-wider">{access.code}</dd></div>
          </dl>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={copy}><Copy className="w-4 h-4 mr-1.5" />{copied ? "Copiado" : "Copiar número y código"}</Button>
        </div>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ Documentos y estado

function DocsPanel({ access, onExit }: { access: Access; onExit: () => void }) {
  const [view, setView] = useState<ApplicantView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef("");

  const load = async () => {
    try { setView(await post<ApplicantView>("/inscripcion/consulta", access)); setError(null); }
    catch (e) { setError(errMsg(e)); }
  };
  useEffect(() => { load(); }, [access.number]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (code: string) => { target.current = code; fileRef.current?.click(); };
  const onFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const raw = ev.target.files?.[0];
    ev.target.value = "";
    if (!raw) return;
    setBusy(target.current); setError(null);
    try {
      const file = await compressImage(raw);
      if (file.size > MAX_MB * 1024 * 1024) throw new Error(`El archivo pesa más de ${MAX_MB} MB. Tome la foto de nuevo o reduzca el PDF.`);
      const form = new FormData();
      form.append("number", access.number);
      form.append("code", access.code);
      form.append("requirementCode", target.current);
      form.append("file", file);
      setView(await call<ApplicantView>("/inscripcion/documentos", { method: "POST", body: form }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const withdraw = async (docId: number) => {
    setBusy(`w${docId}`); setError(null);
    try { setView(await post<ApplicantView>(`/inscripcion/documentos/${docId}/quitar`, access)); }
    catch (e) { setError(errMsg(e)); }
    finally { setBusy(null); }
  };
  const submit = async () => {
    setBusy("submit"); setError(null);
    try { setView(await post<ApplicantView>("/inscripcion/enviar", access)); }
    catch (e) { setError(errMsg(e)); }
    finally { setBusy(null); }
  };

  if (!view) {
    return error ? (
      <Card className="space-y-3"><ErrorBox msg={error} /><Button variant="outline" onClick={onExit}>Volver</Button></Card>
    ) : <Card><Skeleton className="h-40" /></Card>;
  }

  const statusTone = view.status === "APROBADA" || view.status === "MATRICULADA" ? "bg-success/10 text-success" : view.status === "REQUIERE_CORRECCION" || view.status === "RECHAZADA" ? "bg-destructive/10 text-destructive" : "bg-warning/10 text-warning";
  return (
    <div className="space-y-4">
      <Card className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">{view.student}</p>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusTone}`}>{view.statusLabel}</span>
        </div>
        <p className="text-sm text-muted-foreground">{view.organization} · {view.className}{view.semester ? ` · semestre ${view.semester}` : ""}{view.sede ? ` · ${view.sede}` : ""}</p>
        {view.status === "BORRADOR" && <p className="text-sm">Suba los documentos y al final toque <b>Enviar a revisión</b>.</p>}
        {view.status === "ENVIADA" && <p className="text-sm">Recibimos su solicitud{view.submittedAt ? ` el ${formatDate(view.submittedAt)}` : ""}. La sede revisa los documentos; consulte aquí el resultado.</p>}
        {view.status === "APROBADA" && <p className="text-sm">Sus documentos fueron aprobados. La sede lo contactará para completar la matrícula y el pago.</p>}
        {view.status === "MATRICULADA" && <p className="text-sm">¡Ya está matriculado! Bienvenido.</p>}
        {view.correctionNote && <p className="rounded-lg bg-destructive/5 p-3 text-sm"><b>Qué corregir:</b> {view.correctionNote}</p>}
        {view.decisionReason && <p className="rounded-lg bg-muted p-3 text-sm"><b>Motivo:</b> {view.decisionReason}</p>}
      </Card>

      <Card className="space-y-3">
        <h2 className="font-semibold flex items-center gap-2"><FileText className="w-4 h-4" />Documentos</h2>
        <p className="text-xs text-muted-foreground">Fotos (JPG, PNG) o PDF, hasta {MAX_MB} MB. Tome la foto con buena luz, de frente y que se lea todo.</p>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={onFile} />
        <ul className="divide-y">
          {view.requirements.map(r => {
            const st = r.document?.status || "PENDIENTE";
            const meta = DOC_STATE[st] || DOC_STATE.PENDIENTE;
            const Icon = meta.icon;
            const canUpload = view.editable && st !== "APROBADO";
            return (
              <li key={r.code} className="py-3 space-y-1.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{r.name}{!r.required && <span className="font-normal text-muted-foreground"> (opcional)</span>}</p>
                    {r.description && <p className="text-xs text-muted-foreground">{r.description}</p>}
                    <p className={`mt-0.5 flex items-center gap-1 text-xs font-medium ${meta.cls}`}><Icon className="w-3.5 h-3.5" />{meta.label}{r.document && st !== "RECHAZADO" ? ` · ${r.document.fileName}` : ""}</p>
                    {st === "RECHAZADO" && r.document && <p className="text-xs text-destructive">{r.document.rejection}{r.document.rejectionNote ? `: ${r.document.rejectionNote}` : ""}</p>}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    {view.editable && st === "EN_REVISION" && r.document && (
                      <Button type="button" size="icon" variant="ghost" aria-label="Quitar" disabled={!!busy} onClick={() => withdraw(r.document!.id)}>
                        {busy === `w${r.document.id}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                      </Button>
                    )}
                    {canUpload && (
                      <Button type="button" size="sm" variant={st === "PENDIENTE" || st === "RECHAZADO" ? "default" : "outline"} disabled={!!busy} onClick={() => pick(r.code)}>
                        {busy === r.code ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4 mr-1" />}{busy === r.code ? "" : st === "PENDIENTE" ? "Subir" : "Cambiar"}
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        <ErrorBox msg={error} />
        {view.editable && (
          <div className="space-y-2 border-t pt-3">
            {!view.canSubmit && view.missing.length > 0 && <p className="text-xs text-muted-foreground">Falta: {view.missing.join(", ")}.</p>}
            <Button className="w-full" disabled={!view.canSubmit || !!busy} onClick={submit}>
              {busy === "submit" ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}Enviar a revisión
            </Button>
          </div>
        )}
      </Card>
      <div className="flex justify-center"><Button variant="ghost" size="sm" onClick={load}>Actualizar</Button><Button variant="ghost" size="sm" onClick={onExit}>Salir</Button></div>
    </div>
  );
}

function LookupForm({ onFound }: { onFound: (a: Access) => void }) {
  const [number, setNumber] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const a = { number: number.trim().toUpperCase(), code: code.trim().toUpperCase() };
    setBusy(true); setError(null);
    try { await post("/inscripcion/consulta", a); onFound(a); }
    catch (err) { setError(errMsg(err)); }
    finally { setBusy(false); }
  };
  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2"><Search className="w-5 h-5" />Consultar mi solicitud</h2>
        <F label="Número de solicitud" htmlFor="l-num"><Input id="l-num" placeholder="INS-MIN-2027-00001" autoCapitalize="characters" value={number} onChange={e => setNumber(e.target.value)} /></F>
        <F label="Código" htmlFor="l-code"><Input id="l-code" autoCapitalize="characters" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} /></F>
        <ErrorBox msg={error} />
        <Button type="submit" className="w-full" disabled={busy || number.trim().length < 10 || code.trim().length < 6}>{busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Consultar</Button>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ Página

export default function Inscripcion() {
  const location = useLocation();
  const navigate = useNavigate();
  const isStatus = location.pathname.startsWith("/inscripcion/estado");
  const [orgs, setOrgs] = useState<PublicOrg[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [access, setAccess] = useState<Access | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(ACCESS_KEY) || "null"); } catch { return null; }
  });
  // "Recién creada": se conserva al pasar a /inscripcion/estado para seguir mostrando el aviso de guardar el código
  const [fresh, setFresh] = useState(() => sessionStorage.getItem(`${ACCESS_KEY}_nueva`) === "1");

  useEffect(() => {
    if (isStatus) return;
    call<{ organizations: PublicOrg[] }>("/inscripcion/opciones").then(r => setOrgs(r.organizations || [])).catch(e => setLoadError(errMsg(e)));
  }, [isStatus]);

  const keep = (a: Access, isNew = false) => {
    sessionStorage.setItem(ACCESS_KEY, JSON.stringify(a));
    if (isNew) sessionStorage.setItem(`${ACCESS_KEY}_nueva`, "1"); else sessionStorage.removeItem(`${ACCESS_KEY}_nueva`);
    setAccess(a); setFresh(isNew);
    if (!isStatus) navigate("/inscripcion/estado", { replace: false });
    window.scrollTo({ top: 0 });
  };
  const exit = () => { sessionStorage.removeItem(ACCESS_KEY); sessionStorage.removeItem(`${ACCESS_KEY}_nueva`); setAccess(null); setFresh(false); };

  const subtitle = useMemo(() => (isStatus ? "Consulte su solicitud y suba o corrija documentos." : "Llene sus datos, suba sus documentos desde el celular y la sede los revisa."), [isStatus]);

  return (
    <div className="min-h-screen bg-slate-50">
      <BrandHeader subtitle={subtitle} />
      <main className="mx-auto max-w-xl px-4 -mt-6 pb-12 space-y-4">
        {isStatus ? (
          access ? (
            <>
              <AccessCard access={access} fresh={fresh} />
              <DocsPanel key={access.number} access={access} onExit={exit} />
            </>
          ) : (
            <>
              <LookupForm onFound={a => keep(a)} />
              <p className="text-center text-sm text-muted-foreground">¿Aún no tiene solicitud? <Link to="/inscripcion" className="font-medium text-primary underline">Inscríbase aquí</Link></p>
            </>
          )
        ) : loadError ? (
          <Card className="space-y-3"><ErrorBox msg={loadError} /><Button variant="outline" onClick={() => window.location.reload()}>Intentar de nuevo</Button></Card>
        ) : !orgs ? (
          <Card><Skeleton className="h-48" /></Card>
        ) : orgs.length === 0 ? (
          <Card className="space-y-2 text-center">
            <Clock className="w-8 h-8 mx-auto text-muted-foreground" />
            <p className="font-semibold">Las inscripciones en línea están cerradas</p>
            <p className="text-sm text-muted-foreground">Comuníquese con la institución o acérquese a la sede. Si ya tiene una solicitud, puede consultarla.</p>
          </Card>
        ) : (
          <NewApplication orgs={orgs} onCreated={a => keep(a, true)} />
        )}
        {!isStatus && (
          <p className="text-center text-sm text-muted-foreground">¿Ya tiene número y código? <Link to="/inscripcion/estado" className="font-medium text-primary underline">Consultar mi solicitud</Link></p>
        )}
      </main>
    </div>
  );
}
