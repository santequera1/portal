import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ClipboardCheck,
  Inbox,
  Wallet,
  ShieldCheck,
  UserPlus,
  UserCheck,
  Award,
  PieChart,
  MessageSquareWarning,
  CalendarPlus,
  Search,
} from "lucide-react";
import { api } from "@/services/api";
import { can } from "@/lib/finance";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { usePendingCounts } from "@/hooks/usePendingCounts";
import { useLayout } from "@/components/layout/layout-context";
import { modKey } from "@/components/layout/navigation";
import type { DashboardStats } from "@/types";

interface QuickAction {
  id: string;
  label: string;
  /** Qué espera hoy esta acción, en una línea */
  context: string;
  icon: React.ElementType;
  href: string;
  /** Trabajo pendiente: se muestra en naranja */
  count?: number;
}

const MAX_ACTIONS = 6;

/**
 * Acciones de todos los días según el cargo, con lo que está pendiente en cada una.
 * Solo aparece lo que la persona puede hacer; el orden es fijo para que se aprenda dónde está cada cosa.
 */
export function QuickActions({ stats }: { stats?: DashboardStats }) {
  const navigate = useNavigate();
  const { openSearch } = useLayout();
  const { user } = useAuth();
  const role = user?.role;
  const { byHref } = usePendingCounts(role);

  const collects = can(role, "FIN_COLLECT");
  const { data: cash } = useQuery({
    queryKey: ["cash-current"],
    queryFn: () => api.get<{ session: { id: number } | null }>("/cash/current"),
    enabled: collects,
    staleTime: 30_000,
  });

  const period = stats?.currentPeriod?.name;
  const toEnroll = stats?.pendingEnrollment ?? 0;
  const approvals = byHref["/aprobaciones"] || 0;
  const applications = byHref["/solicitudes"] || 0;
  const claims = byHref["/reclamos"] || 0;
  const teaches = can(role, "ACADEMIC_VIEW");

  const all: (QuickAction | false)[] = [
    can(role, "ENROLL") && {
      id: "matricular",
      label: "Matricular",
      icon: ClipboardCheck,
      count: toEnroll,
      // Con estudiantes por matricular se va a la lista (un clic por estudiante); si no, al asistente
      href: toEnroll ? "/matriculas" : "/matriculas?accion=matricular",
      context: toEnroll ? `${toEnroll} por matricular${period ? ` en ${period}` : ""}` : period ? `Al día en ${period}` : "Asistente de matrícula",
    },
    can(role, "APPLICATIONS_REVIEW") && {
      id: "inscripciones",
      label: "Revisar inscripciones",
      icon: Inbox,
      count: applications,
      href: "/solicitudes",
      context: applications ? `${applications} esperando revisión` : "Ninguna por revisar",
    },
    collects && {
      id: "cobrar",
      label: "Cobrar",
      icon: Wallet,
      href: "/caja",
      context: cash === undefined ? "Caja" : cash.session ? "Su caja está abierta" : "Primero abra su caja",
    },
    can(role, "FIN_APPROVE") && {
      id: "aprobar",
      label: "Aprobar solicitudes",
      icon: ShieldCheck,
      count: approvals,
      href: "/aprobaciones",
      context: approvals ? `${approvals} esperan su decisión` : "Nada por aprobar",
    },
    // Quien revisa reclamos lo ve cuando hay nuevos; el cajero siempre, porque ahí registra lo que reporta un acudiente
    ((can(role, "FIN_VIEW") && claims > 0) || role === "CASHIER") && {
      id: "reclamos",
      label: "Reclamos de pago",
      icon: MessageSquareWarning,
      count: claims,
      href: "/reclamos",
      context: claims ? `${claims} sin revisar` : "Un acudiente dice que ya pagó",
    },
    can(role, "STUDENTS_EDIT") && {
      id: "admision",
      label: "Nueva admisión",
      icon: UserPlus,
      href: "/estudiantes?accion=nuevo",
      context: "Registrar un estudiante",
    },
    teaches && {
      id: "asistencia",
      label: "Tomar asistencia",
      icon: UserCheck,
      href: "/asistencia",
      context: "Lista del día por grupo",
    },
    teaches && {
      id: "notas",
      label: "Registrar notas",
      icon: Award,
      href: "/calificaciones",
      context: "Calificaciones por materia",
    },
    can(role, "FIN_VIEW") && {
      id: "cartera",
      label: "Ver cartera",
      icon: PieChart,
      href: "/cartera",
      context: "Quién está atrasado en pagos",
    },
    role !== "CASHIER" && {
      id: "evento",
      label: "Agendar evento",
      icon: CalendarPlus,
      href: "/calendario",
      context: "Reuniones, entregas, fechas",
    },
  ];
  const actions = all.filter((a): a is QuickAction => !!a).slice(0, MAX_ACTIONS);

  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-card sm:p-6" aria-labelledby="acciones-rapidas">
      <h3 id="acciones-rapidas" className="font-heading text-lg font-semibold text-foreground">Acciones rápidas</h3>
      <p className="mb-4 text-sm text-muted-foreground">Lo de todos los días, con lo que está pendiente.</p>

      <div className="grid grid-cols-2 gap-2.5">
        {actions.map(a => {
          const Icon = a.icon;
          const waiting = (a.count ?? 0) > 0;
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => navigate(a.href)}
              className={cn(
                "group relative flex min-h-[104px] flex-col items-start gap-2.5 rounded-xl border p-3.5 text-left transition-[border-color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                waiting
                  ? "border-accent/35 bg-accent/[0.05] hover:border-accent/60 hover:bg-accent/[0.08]"
                  : "border-border bg-background/60 hover:border-primary/30 hover:bg-card hover:shadow-sm"
              )}
            >
              <span className="flex w-full items-start justify-between gap-2">
                <span
                  className={cn(
                    "grid h-9 w-9 place-items-center rounded-lg transition-colors",
                    waiting ? "bg-accent text-accent-foreground" : "bg-primary/[0.08] text-primary group-hover:bg-primary group-hover:text-primary-foreground"
                  )}
                >
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                {waiting && (
                  <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-bold tabular-nums text-accent-foreground">
                    {a.count! > 99 ? "99+" : a.count}
                  </span>
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold leading-snug text-foreground">{a.label}</span>
                <span className={cn("mt-0.5 block text-xs leading-snug", waiting ? "font-medium text-accent" : "text-muted-foreground")}>{a.context}</span>
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={openSearch}
        className="mt-3 flex h-11 w-full items-center gap-3 rounded-xl border border-dashed border-border px-3.5 text-left text-sm text-muted-foreground transition-colors hover:border-primary/30 hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="flex-1 truncate">Buscar estudiante o página</span>
        <kbd className="inline-flex h-6 items-center rounded-md border border-border bg-card px-1.5 font-sans text-[11px] font-semibold">{modKey} K</kbd>
      </button>
    </section>
  );
}
