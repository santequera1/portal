/**
 * Matrícula por periodo e inscripción en línea: tipos, etiquetas y utilidades de pantalla.
 * Las reglas viven en el servidor (server/src/services/enrollment.service.ts y registration.service.ts).
 */

export type EnrollmentStatus = "ACTIVA" | "APROBADA" | "REPROBADA" | "RETIRADA" | "GRADUADA" | "ANULADA";
export type ClosingStatus = "APROBADA" | "REPROBADA" | "RETIRADA" | "GRADUADA";
export type ApplicationStatus = "BORRADOR" | "ENVIADA" | "REQUIERE_CORRECCION" | "APROBADA" | "MATRICULADA" | "RECHAZADA" | "CANCELADA";
export type DocStatus = "EN_REVISION" | "APROBADO" | "RECHAZADO" | "REEMPLAZADO" | "RETIRADO";

export const ENROLLMENT_STATUS: Record<EnrollmentStatus, { label: string; className: string }> = {
  ACTIVA: { label: "Activa", className: "bg-success/10 text-success border-success/20" },
  APROBADA: { label: "Aprobada", className: "bg-primary/10 text-primary border-primary/20" },
  REPROBADA: { label: "Reprobada", className: "bg-destructive/10 text-destructive border-destructive/20" },
  RETIRADA: { label: "Retirada", className: "bg-muted text-muted-foreground border-border" },
  GRADUADA: { label: "Graduada", className: "bg-primary/10 text-primary border-primary/20" },
  ANULADA: { label: "Anulada", className: "bg-muted text-muted-foreground line-through border-border" },
};

export const CLOSING_LABEL: Record<ClosingStatus, string> = {
  APROBADA: "Aprobó (pasa al siguiente)",
  REPROBADA: "Reprobó (repite)",
  RETIRADA: "Se retiró",
  GRADUADA: "Se graduó",
};

export const APPLICATION_STATUS: Record<ApplicationStatus, { label: string; className: string; hint: string }> = {
  BORRADOR: { label: "Sin enviar", className: "bg-muted text-muted-foreground border-border", hint: "El aspirante aún está subiendo documentos" },
  ENVIADA: { label: "Por revisar", className: "bg-warning/10 text-warning border-warning/20", hint: "Esperando revisión de documentos" },
  REQUIERE_CORRECCION: { label: "Requiere corrección", className: "bg-destructive/10 text-destructive border-destructive/20", hint: "El aspirante debe corregir o volver a subir algo" },
  APROBADA: { label: "Lista para matricular", className: "bg-success/10 text-success border-success/20", hint: "Documentos obligatorios aprobados" },
  MATRICULADA: { label: "Matriculada", className: "bg-primary/10 text-primary border-primary/20", hint: "Ya es estudiante" },
  RECHAZADA: { label: "Rechazada", className: "bg-muted text-muted-foreground border-border", hint: "No procede" },
  CANCELADA: { label: "Cancelada", className: "bg-muted text-muted-foreground border-border", hint: "" },
};

export const DOC_STATUS: Record<DocStatus | "PENDIENTE", { label: string; className: string }> = {
  PENDIENTE: { label: "Pendiente de carga", className: "bg-muted text-muted-foreground border-border" },
  EN_REVISION: { label: "En revisión", className: "bg-warning/10 text-warning border-warning/20" },
  APROBADO: { label: "Aprobado", className: "bg-success/10 text-success border-success/20" },
  RECHAZADO: { label: "Rechazado", className: "bg-destructive/10 text-destructive border-destructive/20" },
  REEMPLAZADO: { label: "Reemplazado", className: "bg-muted text-muted-foreground border-border" },
  RETIRADO: { label: "Retirado", className: "bg-muted text-muted-foreground border-border" },
};

export const DOC_TYPE_LABEL: Record<string, string> = {
  RC: "Registro civil",
  TI: "Tarjeta de identidad",
  CC: "Cédula de ciudadanía",
  CE: "Cédula de extranjería",
  PPT: "Permiso por protección temporal (PPT)",
  PAS: "Pasaporte",
};

export const RELATIONSHIP_LABEL: Record<string, string> = { MADRE: "Madre", PADRE: "Padre", ACUDIENTE: "Acudiente", OTRO: "Otro" };

export interface PeriodInfo { id: number; name: string; type: "ANUAL" | "SEMESTRAL"; startDate: string; endDate: string; organizationId: number }
export interface SectionLite { id: number; name: string; classId: number }
export interface ClassOption { id: number; name: string; order: number; category: string; periodType: "ANUAL" | "SEMESTRAL"; totalSemesters: number | null; enrollmentFee?: number | null; tuitionAmount?: number | null; installments?: number | null; isProgram: boolean; sections: SectionLite[] }
export interface SedeLite { id: number; name: string; organizationId: number }
export interface PlanOption { id: number; name: string; description?: string | null; enrollmentFee: number; tuitionAmount: number; discountPercent: number; installments: number; frequency: string }
export interface OrgOption { id: number; name: string; code: string; sessions: PeriodInfo[]; currentSessionId: number | null; classes: ClassOption[]; sedes: SedeLite[] }
export interface EnrollmentOptions { organizations: OrgOption[]; plans: PlanOption[]; canEditPrices: boolean; canManage: boolean }

export interface Enrollment {
  id: number;
  number: string | null;
  studentId: number;
  organizationId: number;
  sedeId: number | null;
  sedeName?: string | null;
  academicSessionId: number;
  classId: number;
  sectionId: number;
  semester: number | null;
  status: EnrollmentStatus;
  source: "MANUAL" | "INSCRIPCION" | "HISTORICO";
  enrolledAt: string;
  endedAt: string | null;
  endReason: string | null;
  notes: string | null;
  student?: { id: number; name: string; lastName?: string | null; admissionNo: string; numeroIdentificacion?: string | null };
  class?: { id: number; name: string };
  section?: { id: number; name: string };
  session?: { id: number; name: string; type?: string };
  organization?: { name: string };
}

export interface Suggestion { classId: number | null; sectionId: number | null; sedeId: number | null; semester: number | null; previousOutcome: ClosingStatus; note: string }

export interface PendingRow {
  kind: "RENOVAR" | "MITAD_DE_AÑO";
  enrollment: Enrollment;
  student: { id: number; name: string; lastName?: string | null; admissionNo: string; numeroIdentificacion?: string | null; phone?: string | null; acudienteTelefono?: string | null };
  next?: { id: number; name: string };
}

export const studentName = (s?: { name?: string; lastName?: string | null } | null) => (s ? `${s.name || ""} ${s.lastName || ""}`.trim() : "");

export const placementLabel = (e: Pick<Enrollment, "semester"> & { class?: { name: string }; section?: { name: string } }) =>
  `${e.class?.name || ""}${e.semester ? ` · semestre ${e.semester}` : ""}${e.section?.name ? ` · grupo ${e.section.name}` : ""}`;

/** Fecha local YYYY-MM-DD (sin pasar por UTC) */
export function todayISO(d = new Date()) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
}

export function addMonthsISO(iso: string, months: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(d, last));
  return date.toISOString().slice(0, 10);
}

export function ageFromBirth(iso: string, on = new Date()) {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  let age = on.getFullYear() - y;
  if (on.getMonth() + 1 < m || (on.getMonth() + 1 === m && on.getDate() < d)) age--;
  return age;
}

/**
 * Reduce una foto antes de subirla (máx. 1800 px, JPEG): pesa menos con datos móviles
 * y, al redibujarla, se pierden los metadatos (incluida la ubicación GPS).
 * Los PDF y lo que el navegador no pueda abrir se suben tal cual.
 */
export async function compressImage(file: File, maxSide = 1800, quality = 0.82): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob: Blob | null = await new Promise(r => canvas.toBlob(r, "image/jpeg", quality));
    // Se sube siempre la versión redibujada, aunque pese un poco más: así nunca viaja la ubicación de la foto
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/** Abre un documento protegido (requiere token, por eso no sirve un <a href> directo) */
export async function openStudentDocument(id: number) {
  const token = localStorage.getItem("minerva_token");
  const res = await fetch(`/api/applications/documents/${id}/file`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error("No se pudo abrir el documento");
  return URL.createObjectURL(await res.blob());
}

export async function staffUploadDocument(applicationId: number, requirementCode: string, file: File) {
  const form = new FormData();
  form.append("requirementCode", requirementCode);
  form.append("file", await compressImage(file));
  const token = localStorage.getItem("minerva_token");
  const res = await fetch(`/api/applications/${applicationId}/documents`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "No se pudo subir el documento");
  return data;
}
