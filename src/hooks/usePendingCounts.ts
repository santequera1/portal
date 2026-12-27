import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { can } from "@/lib/finance";
import { useApplicationsPending } from "@/hooks/useApplications";
import type { UserRole } from "@/types";

export interface PendingItem {
  key: "approvals" | "applications" | "claims";
  count: number;
  title: string;
  detail: string;
  href: string;
}

/** Lo que espera a esta persona según su cargo: aprobaciones, inscripciones por revisar y reclamos nuevos. */
export function usePendingCounts(role?: UserRole) {
  const isApprover = can(role, "FIN_APPROVE");
  const isReviewer = can(role, "APPLICATIONS_REVIEW");
  const seesClaims = can(role, "FIN_VIEW");

  const approvals = useQuery({
    queryKey: ["approvals", "pending-count"],
    queryFn: () => api.get<{ pendingCount: number }>("/approvals?status=PENDING&limit=1"),
    enabled: isApprover,
    refetchInterval: 60_000,
  });
  const applications = useApplicationsPending(isReviewer);
  const claims = useQuery({
    queryKey: ["claims", "open-count"],
    queryFn: () => api.get<{ total: number }>("/claims?status=OPEN&limit=1"),
    enabled: seesClaims,
    refetchInterval: 60_000,
  });

  const items: PendingItem[] = [];
  const a = isApprover ? approvals.data?.pendingCount ?? 0 : 0;
  const i = isReviewer ? applications.data?.pending ?? 0 : 0;
  const c = seesClaims ? claims.data?.total ?? 0 : 0;
  if (a) items.push({ key: "approvals", count: a, title: a === 1 ? "1 solicitud por aprobar" : `${a} solicitudes por aprobar`, detail: "Anulaciones, descuentos y cambios de valor", href: "/aprobaciones" });
  if (i) items.push({ key: "applications", count: i, title: i === 1 ? "1 inscripción por revisar" : `${i} inscripciones por revisar`, detail: "Aspirantes que enviaron sus documentos", href: "/solicitudes" });
  if (c) items.push({ key: "claims", count: c, title: c === 1 ? "1 reclamo de pago nuevo" : `${c} reclamos de pago nuevos`, detail: "Acudientes que dicen haber pagado", href: "/reclamos" });

  return {
    items,
    total: a + i + c,
    byHref: { "/aprobaciones": a, "/solicitudes": i, "/reclamos": c } as Record<string, number>,
  };
}
