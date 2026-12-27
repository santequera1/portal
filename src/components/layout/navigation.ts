import {
  LayoutDashboard,
  GraduationCap,
  BookOpen,
  CreditCard,
  UserCog,
  Settings,
  UserCheck,
  ClipboardList,
  Award,
  CalendarDays,
  Wallet,
  ShieldCheck,
  MessageSquareWarning,
  PieChart,
  FileSearch,
  ClipboardCheck,
  Inbox,
} from "lucide-react";
import type { UserRole } from "@/types";

export interface NavItem {
  title: string;
  icon: React.ElementType;
  href: string;
  roles?: UserRole[];
  /** Palabras extra para encontrarlo con Ctrl+K */
  keywords?: string[];
}

export interface NavGroup {
  label: string | null;
  items: NavItem[];
}

/** Menú del portal, agrupado por área de trabajo. Lo usan el menú lateral y la búsqueda Ctrl+K. */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: null,
    items: [
      { title: "Inicio", icon: LayoutDashboard, href: "/", keywords: ["dashboard", "resumen", "panel"] },
      { title: "Calendario", icon: CalendarDays, href: "/calendario", keywords: ["eventos", "agenda"] },
    ],
  },
  {
    label: "Estudiantes",
    items: [
      { title: "Estudiantes", icon: GraduationCap, href: "/estudiantes", keywords: ["alumnos", "fichas", "admision"] },
      { title: "Matrículas", icon: ClipboardCheck, href: "/matriculas", roles: ["SUPER_ADMIN", "ADMIN", "ASSISTANT"], keywords: ["matricular", "periodos"] },
      { title: "Inscripciones", icon: Inbox, href: "/solicitudes", roles: ["SUPER_ADMIN", "ADMIN", "ASSISTANT"], keywords: ["solicitudes", "aspirantes", "documentos", "en linea"] },
    ],
  },
  {
    label: "Académico",
    items: [
      { title: "Estructura académica", icon: BookOpen, href: "/academico", keywords: ["academico", "cursos", "materias", "grados", "programas", "secciones", "docentes"] },
      { title: "Asistencia", icon: UserCheck, href: "/asistencia", roles: ["SUPER_ADMIN", "ADMIN", "TEACHER"], keywords: ["faltas", "lista"] },
      { title: "Exámenes", icon: ClipboardList, href: "/examenes", keywords: ["evaluaciones", "pruebas"] },
      { title: "Calificaciones", icon: Award, href: "/calificaciones", roles: ["SUPER_ADMIN", "ADMIN", "TEACHER"], keywords: ["notas", "boletines"] },
    ],
  },
  {
    label: "Pagos",
    items: [
      { title: "Caja", icon: Wallet, href: "/caja", roles: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "CASHIER"], keywords: ["cobrar", "recibo", "pago", "abrir caja", "cierre"] },
      { title: "Finanzas", icon: CreditCard, href: "/finanzas", roles: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT"], keywords: ["cuotas", "ingresos", "gastos", "reportes"] },
      { title: "Cartera", icon: PieChart, href: "/cartera", roles: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT"], keywords: ["morosos", "deudas", "paz y salvo"] },
      { title: "Reclamos de pago", icon: MessageSquareWarning, href: "/reclamos", roles: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "CASHIER"], keywords: ["reclamo", "acudiente"] },
    ],
  },
  {
    label: "Control",
    items: [
      { title: "Aprobaciones", icon: ShieldCheck, href: "/aprobaciones", roles: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "CASHIER"], keywords: ["anulaciones", "descuentos", "solicitudes"] },
      { title: "Control y auditoría", icon: FileSearch, href: "/control", roles: ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT"], keywords: ["auditoria", "bitacora", "alertas"] },
    ],
  },
  {
    label: "Administración",
    items: [
      { title: "Personal", icon: UserCog, href: "/personal", roles: ["SUPER_ADMIN", "ADMIN"], keywords: ["profesores", "empleados", "cuentas", "usuarios"] },
      { title: "Configuración", icon: Settings, href: "/configuracion", roles: ["SUPER_ADMIN", "ADMIN"], keywords: ["configuracion", "planes de pago", "sedes", "usuarios", "tipos de cuota"] },
    ],
  },
];

/** El cajero no ve módulos académicos que no le corresponden */
const CASHIER_HIDDEN = ["/academico", "/asistencia", "/examenes", "/calificaciones", "/calendario"];

export function visibleNavGroups(role?: UserRole): NavGroup[] {
  return NAV_GROUPS
    .map(g => ({
      ...g,
      items: g.items.filter(item => {
        if (role === "CASHIER" && CASHIER_HIDDEN.includes(item.href)) return false;
        if (!item.roles) return true;
        return !!role && item.roles.includes(role);
      }),
    }))
    .filter(g => g.items.length > 0);
}

const isUpper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();

/** "AURELIANO JOSE REDONDO GARCIA" → "Aureliano Jose Redondo Garcia" (respeta nombres ya escritos bien) */
export function displayName(name?: string | null) {
  const n = (name || "").trim().replace(/\s+/g, " ");
  if (!n) return "Usuario";
  if (!isUpper(n)) return n;
  return n.toLowerCase().replace(/(^|\s|-)(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}

/** Nombre corto: primer nombre + primer apellido ("Aureliano Redondo") */
export function shortName(name?: string | null) {
  const words = displayName(name).split(" ");
  if (words.length >= 4) return `${words[0]} ${words[2]}`;
  if (words.length === 3) return `${words[0]} ${words[1]}`;
  return words.join(" ");
}

export function initialsOf(name?: string | null) {
  const words = shortName(name).split(" ").filter(Boolean);
  return (words.map(w => w[0]).slice(0, 2).join("") || "U").toUpperCase();
}

/** Tecla de los atajos según el sistema: ⌘ en Mac, Ctrl en Windows */
export const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
