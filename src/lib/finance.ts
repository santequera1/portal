import QRCode from "qrcode";

/** Pesos colombianos sin decimales */
export const formatCOP = (value: number | null | undefined) =>
  new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(
    Math.round(value || 0),
  );

/** Las fechas sin hora (vencimientos, nacimientos) se guardan a las 00:00 UTC: se muestran en UTC para no correrse un día en Colombia */
const isDateOnly = (d: string | Date) =>
  typeof d === "string" ? /^\d{4}-\d{2}-\d{2}(T00:00:00(\.000)?Z)?$/.test(d) : d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;

export const formatDate = (d: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" }) =>
  d ? new Date(d).toLocaleDateString("es-CO", isDateOnly(d) ? { timeZone: "UTC", ...opts } : opts) : "—";

export const formatDateTime = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString("es-CO", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

export const METHOD_LABEL: Record<string, string> = {
  CASH: "Efectivo",
  TRANSFER: "Transferencia / consignación",
  CARD: "Tarjeta",
  CHECK: "Cheque",
  BALANCE: "Saldo a favor",
};
export const methodLabel = (m?: string | null) => (m ? METHOD_LABEL[m] || m : "—");

export const BANKS = ["Nequi", "Daviplata", "Bancolombia", "Banco de Bogotá", "Davivienda", "BBVA", "Banco Agrario", "Otro"];

export const FEE_STATUS: Record<string, { label: string; className: string }> = {
  PAID: { label: "Pagada", className: "bg-success/10 text-success border-success/20" },
  PARTIAL: { label: "Abono parcial", className: "bg-warning/10 text-warning border-warning/20" },
  PENDING: { label: "Pendiente", className: "bg-muted text-muted-foreground border-border" },
  OVERDUE: { label: "Vencida", className: "bg-destructive/10 text-destructive border-destructive/20" },
  VOIDED: { label: "Anulada", className: "bg-muted text-muted-foreground line-through border-border" },
};

export const APPROVAL_STATUS: Record<string, { label: string; className: string }> = {
  PENDING: { label: "Pendiente", className: "bg-warning/10 text-warning border-warning/20" },
  APPROVED: { label: "Aprobada", className: "bg-success/10 text-success border-success/20" },
  REJECTED: { label: "Rechazada", className: "bg-destructive/10 text-destructive border-destructive/20" },
  CANCELLED: { label: "Cancelada", className: "bg-muted text-muted-foreground border-border" },
  FAILED: { label: "Falló", className: "bg-destructive/10 text-destructive border-destructive/20" },
};

export const CLAIM_STATUS: Record<string, { label: string; className: string }> = {
  OPEN: { label: "Abierto", className: "bg-warning/10 text-warning border-warning/20" },
  INVESTIGATING: { label: "En investigación", className: "bg-primary/10 text-primary border-primary/20" },
  VALIDATED: { label: "Validado", className: "bg-success/10 text-success border-success/20" },
  REJECTED: { label: "Rechazado", className: "bg-destructive/10 text-destructive border-destructive/20" },
};

export const CASH_STATUS: Record<string, { label: string; className: string }> = {
  OPEN: { label: "Abierta", className: "bg-success/10 text-success border-success/20" },
  CLOSED: { label: "Cerrada — por revisar", className: "bg-warning/10 text-warning border-warning/20" },
  REVIEWED: { label: "Revisada", className: "bg-muted text-muted-foreground border-border" },
};

export const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: "Super administrador",
  ADMIN: "Administrador",
  ACCOUNTANT: "Contador",
  CASHIER: "Cajero",
  ASSISTANT: "Asistente administrativo",
  TEACHER: "Profesor",
  STUDENT: "Estudiante",
  PARENT: "Acudiente",
};

/** Permisos (espejo de server/src/config/permissions.ts) */
const PERM = {
  FIN_COLLECT: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "CASHIER"],
  FIN_VIEW: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT"],
  FIN_MANAGE: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT"],
  FIN_APPROVE: ["SUPER_ADMIN", "ADMIN"],
  CASH_REVIEW: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT"],
  AUDIT_VIEW: ["SUPER_ADMIN", "ADMIN"],
  FIN_CONFIG: ["SUPER_ADMIN", "ADMIN"],
  STAFF_AREA: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "CASHIER", "TEACHER", "ASSISTANT"],
  STUDENTS_VIEW: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "CASHIER", "TEACHER", "ASSISTANT"],
  STUDENTS_EDIT: ["SUPER_ADMIN", "ADMIN", "ASSISTANT"],
  ENROLL: ["SUPER_ADMIN", "ADMIN", "ASSISTANT"],
  ENROLL_MANAGE: ["SUPER_ADMIN", "ADMIN"],
  APPLICATIONS_REVIEW: ["SUPER_ADMIN", "ADMIN", "ASSISTANT"],
  APPLICATIONS_CONFIG: ["SUPER_ADMIN", "ADMIN"],
  ACADEMIC_VIEW: ["SUPER_ADMIN", "ADMIN", "TEACHER"],
  STAFF_DIRECTORY: ["SUPER_ADMIN", "ADMIN"],
} as const;
export type FinPerm = keyof typeof PERM;
export const can = (role: string | undefined, perm: FinPerm) => !!role && (PERM[perm] as readonly string[]).includes(role);

export const studentFullName = (s?: { name?: string; lastName?: string | null } | null) =>
  s ? `${s.name || ""} ${s.lastName || ""}`.trim() : "";

/** Datos de encabezado de documentos según institución */
export function orgHeader(orgName?: string | null) {
  const name = orgName || "Institución Educativa";
  const isFundisalud = name.toLowerCase().includes("fundisalud");
  return {
    name,
    subtitle: isFundisalud ? "Fundación integral para la enseñanza y la salud" : "",
    city: "Cartagena - Arjona",
    licenses: isFundisalud
      ? "Licencia de funcionamiento #1408 del 13 de abril del 2021"
      : "Licencia #0689 del 12 de abril del 2023 | Licencia #3276 del 02 de diciembre del 2024",
  };
}

export const verificationUrl = (code: string) => `${window.location.origin}/verificar/${code}`;

export async function qrSvg(text: string, size = 96): Promise<string> {
  return QRCode.toString(text, { type: "svg", margin: 0, width: size, errorCorrectionLevel: "M" });
}

export const escapeHtml = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Abre una ventana con el HTML y lanza la impresión.
 * Si hay trabajo asíncrono antes de imprimir, abra la ventana primero con openPrintWindow()
 * (dentro del clic) y pásela aquí; si no, el navegador bloquea la ventana emergente.
 */
export function openPrintWindow() {
  const w = window.open("", "_blank");
  w?.document.write("<p style='font-family:sans-serif;padding:24px'>Preparando documento…</p>");
  return w;
}

export function printHtml(title: string, body: string, extraCss = "", win?: Window | null) {
  const w = win ?? window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  @page { size: letter; margin: 10mm; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #111; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #e5e5e5; font-size: 10px; }
  th { background: #f3f4f6; font-weight: 600; }
  td.num, th.num { text-align: right; font-family: 'Courier New', monospace; }
  .muted { color: #666; }
  @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  ${extraCss}
</style></head><body>${body}<script>window.onload=function(){setTimeout(function(){window.print();},150);}<\/script></body></html>`);
  w.document.close();
  return true;
}

/** Descarga filas como CSV (abre en Excel con tildes correctas) */
export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  const esc = (v: unknown) => {
    const s = String(v ?? "");
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = "﻿" + [headers, ...rows].map(r => r.map(esc).join(";")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
