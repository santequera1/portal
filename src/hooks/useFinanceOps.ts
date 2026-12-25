/**
 * Hooks de las operaciones financieras antifraude:
 * caja, pagos, aprobaciones, reclamos, adjuntos, reportes, auditoría, estado de cuenta.
 */
import { useQuery, useMutation, useQueryClient, QueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import type {
  ApprovalRequest, ApprovalType, Attachment, AuditLogEntry, CashSession, CashTotals, Certificate,
  Payment, PaymentClaim, Receipt, StudentStatement,
} from "@/types";

const qs = (params?: Record<string, unknown>) => {
  const q = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  });
  const s = q.toString();
  return s ? `?${s}` : "";
};

/** Todo lo que puede cambiar cuando se mueve dinero */
export function invalidateFinance(qc: QueryClient) {
  for (const key of [
    "fees", "payments", "receipts", "transactions", "finance-summary", "student", "students", "statement",
    "cash-current", "cash-sessions", "cash-session", "approvals", "claims", "claim", "aging", "collections", "audit",
  ]) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

function useFinanceMutation<TVars, TData = unknown>(fn: (v: TVars) => Promise<TData>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => invalidateFinance(qc) });
}

// ---------------------------------------------------------------- Caja
export interface CurrentCash {
  session: CashSession | null;
  totals?: CashTotals;
  payments?: Payment[];
}

export const useCurrentCash = () =>
  useQuery({ queryKey: ["cash-current"], queryFn: () => api.get<CurrentCash>("/cash/current"), staleTime: 10_000 });

export const useOpenCash = () =>
  useFinanceMutation((v: { openingAmount: number; organizationId?: number | null; notes?: string }) => api.post<CashSession>("/cash/open", v));

export const useCloseCash = () =>
  useFinanceMutation((v: { declaredCash: number; notes?: string; denominations?: Record<string, number> }) =>
    api.post<{ session: CashSession; totals: CashTotals }>("/cash/close", v),
  );

export const useCashSessions = (params?: { status?: string; userId?: number; from?: string; to?: string; page?: number; limit?: number }) =>
  useQuery({
    queryKey: ["cash-sessions", params],
    queryFn: () => api.get<{ sessions: CashSession[]; total: number; totalPages: number }>(`/cash/sessions${qs(params)}`),
  });

export interface CashSessionDetail {
  session: CashSession & { totalsByMethod: Record<string, number> | null };
  payments: Payment[];
  expenses: any[];
  liveTotals: CashTotals;
  voidedAfterClose: Payment[];
}
export const useCashSession = (id: number | null) =>
  useQuery({ queryKey: ["cash-session", id], queryFn: () => api.get<CashSessionDetail>(`/cash/sessions/${id}`), enabled: !!id });

export const useReviewCash = () =>
  useFinanceMutation(({ id, notes }: { id: number; notes?: string }) => api.post(`/cash/sessions/${id}/review`, { notes }));

// ---------------------------------------------------------------- Pagos
export interface NewPayment {
  studentId: number;
  allocations: Array<{ feeId: number; amount: number }>;
  creditAmount?: number;
  method: string;
  bank?: string;
  reference?: string;
  payerName?: string;
  payerDocument?: string;
  notes?: string;
  attachmentIds?: number[];
}

export const useRegisterPayment = () =>
  useFinanceMutation((v: NewPayment) => api.post<Payment & { receipt: Receipt }>("/payments", v));

export const usePaymentsList = (params?: {
  studentId?: number; receivedById?: number; status?: string; method?: string; source?: string;
  from?: string; to?: string; organizationId?: number; cashSessionId?: number; search?: string; page?: number; limit?: number;
}) =>
  useQuery({
    queryKey: ["payments", params],
    queryFn: () => api.get<{ payments: Payment[]; total: number; totalAmount: number; totalPages: number }>(`/payments${qs(params)}`),
  });

export const usePaymentDetail = (id: number | null) =>
  useQuery({ queryKey: ["payments", "detail", id], queryFn: () => api.get<Payment>(`/payments/${id}`), enabled: !!id });

export const checkReference = (method: string, reference: string) =>
  api.get<{ duplicate: null | { id: number; amount: number; paidAt: string; receipt?: { receiptNumber: string } } }>(
    `/payments/check-reference${qs({ method, reference })}`,
  );

export const registerReceiptPrint = (paymentId: number) => api.post<Receipt>(`/payments/${paymentId}/print`, {});

export const useRequestVoidPayment = () =>
  useFinanceMutation(({ paymentId, reason }: { paymentId: number; reason: string }) =>
    api.post<{ message: string; request: ApprovalRequest }>(`/payments/${paymentId}/void-request`, { reason }),
  );

// ---------------------------------------------------------------- Cuotas (solicitudes)
export const useRequestVoidFee = () =>
  useFinanceMutation(({ feeId, reason }: { feeId: number; reason: string }) =>
    api.post<{ message: string; request: ApprovalRequest }>(`/fees/${feeId}/void-request`, { reason }),
  );

export const useRequestDiscount = () =>
  useFinanceMutation(({ feeId, discount, reason }: { feeId: number; discount: number; reason: string }) =>
    api.post<{ message: string; request: ApprovalRequest }>(`/fees/${feeId}/discount-request`, { discount, reason }),
  );

export const useRequestVoidTransaction = () =>
  useFinanceMutation(({ transactionId, reason }: { transactionId: number; reason: string }) =>
    api.post<{ message: string; request: ApprovalRequest }>(`/transactions/${transactionId}/void-request`, { reason }),
  );

// ---------------------------------------------------------------- Aprobaciones
export const useApprovals = (params?: { status?: string; type?: string; mine?: boolean; page?: number }) =>
  useQuery({
    queryKey: ["approvals", params],
    queryFn: () =>
      api.get<{ requests: ApprovalRequest[]; total: number; pendingCount: number; totalPages: number }>(`/approvals${qs(params)}`),
    refetchInterval: 60_000,
  });

export const useCreateApproval = () =>
  useFinanceMutation((v: { type: ApprovalType; payload: any; reason: string; attachmentIds?: number[] }) => api.post<ApprovalRequest>("/approvals", v));

export const useApprove = () =>
  useFinanceMutation(({ id, notes }: { id: number; notes?: string }) => api.post(`/approvals/${id}/approve`, { notes }));

export const useReject = () =>
  useFinanceMutation(({ id, notes }: { id: number; notes: string }) => api.post(`/approvals/${id}/reject`, { notes }));

export const useCancelApproval = () => useFinanceMutation((id: number) => api.post(`/approvals/${id}/cancel`, {}));

// ---------------------------------------------------------------- Reclamos
export interface ClaimsResponse {
  claims: PaymentClaim[];
  total: number;
  totalPages: number;
  byReceiver: Array<{ name: string; count: number; amount: number; validated: number }>;
}
export const useClaims = (params?: { status?: string; studentId?: number; search?: string; page?: number }) =>
  useQuery({ queryKey: ["claims", params], queryFn: () => api.get<ClaimsResponse>(`/claims${qs(params)}`) });

export const useClaim = (id: number | null) =>
  useQuery({ queryKey: ["claim", id], queryFn: () => api.get<PaymentClaim>(`/claims/${id}`), enabled: !!id });

export const useCreateClaim = () =>
  useFinanceMutation((v: Record<string, unknown>) => api.post<PaymentClaim>("/claims", v));

export const useAddClaimNote = () =>
  useFinanceMutation(({ id, text, startInvestigation }: { id: number; text: string; startInvestigation?: boolean }) =>
    api.post(`/claims/${id}/notes`, { text, startInvestigation }),
  );

export const useValidateClaim = () =>
  useFinanceMutation(({ id, ...body }: { id: number; allocations: Array<{ feeId: number; amount: number }>; creditAmount?: number; method: string; bank?: string; reference?: string; paidAt: string; reason: string }) =>
    api.post<{ message: string; request: ApprovalRequest }>(`/claims/${id}/validate`, body),
  );

export const useRejectClaim = () =>
  useFinanceMutation(({ id, resolution }: { id: number; resolution: string }) => api.post(`/claims/${id}/reject`, { resolution }));

// ---------------------------------------------------------------- Adjuntos
/** Sube un soporte. entityId 0 = aún no existe el registro (se vincula al crearlo). */
export async function uploadAttachment(file: File, entityType: string, entityId = 0): Promise<Attachment> {
  const form = new FormData();
  form.append("file", file);
  form.append("entityType", entityType);
  form.append("entityId", String(entityId));
  const token = localStorage.getItem("minerva_token");
  const res = await fetch("/api/attachments", { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Error al subir archivo");
  return data;
}

/** Abre un adjunto (requiere token, por eso no sirve un <a href> directo) */
export async function openAttachment(id: number) {
  const token = localStorage.getItem("minerva_token");
  const res = await fetch(`/api/attachments/${id}/file`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error("No se pudo abrir el archivo");
  const blob = await res.blob();
  window.open(URL.createObjectURL(blob), "_blank");
}

export const useAttachments = (entityType: string, entityId: number | null) =>
  useQuery({
    queryKey: ["attachments", entityType, entityId],
    queryFn: () => api.get<Attachment[]>(`/attachments${qs({ entityType, entityId })}`),
    enabled: !!entityId,
  });

// ---------------------------------------------------------------- Estado de cuenta / certificados
export const useStatement = (studentId: number | null) =>
  useQuery({ queryKey: ["statement", studentId], queryFn: () => api.get<StudentStatement>(`/students/${studentId}/statement`), enabled: !!studentId });

export const useCertificates = (studentId: number | null) =>
  useQuery({ queryKey: ["statement", "certs", studentId], queryFn: () => api.get<Certificate[]>(`/students/${studentId}/certificates`), enabled: !!studentId });

export const useIssueCertificate = () =>
  useFinanceMutation(({ studentId, type, scope }: { studentId: number; type: "PAZ_Y_SALVO" | "ESTADO_CUENTA"; scope?: "TOTAL" | "A_LA_FECHA" }) =>
    api.post<Certificate>(`/students/${studentId}/certificates`, { type, scope }),
  );

// ---------------------------------------------------------------- Reportes
export interface AgingRow {
  student: any;
  contactName: string | null;
  contactPhone: string | null;
  notDue: number; d1_30: number; d31_60: number; d61_90: number; d90p: number;
  overdueTotal: number; total: number; maxDaysOverdue: number; overdueFees: number; oldestOverdue: string | null;
}
export interface AgingResponse {
  buckets: Array<{ key: string; label: string }>;
  totals: Record<string, number>;
  debtorsCount: number;
  rows: AgingRow[];
  byClass: Array<{ classId: number; className: string; organization: string; students: number; overdue: number; total: number }>;
  generatedAt: string;
}
export const useAging = (params?: { organizationId?: number; classId?: number; sedeId?: number; minDaysOverdue?: number; onlyOverdue?: boolean }) =>
  useQuery({ queryKey: ["aging", params], queryFn: () => api.get<AgingResponse>(`/finance-reports/aging${qs(params)}`) });

export const useCollections = (params?: { from?: string; to?: string; organizationId?: number }) =>
  useQuery({
    queryKey: ["collections", params],
    queryFn: () =>
      api.get<{
        total: number; count: number;
        byCashier: Array<{ userId: number; name: string; count: number; total: number; byMethod: Record<string, number> }>;
        byDay: Array<{ day: string; count: number; total: number; byMethod: Record<string, number> }>;
        bySource: Record<string, number>;
      }>(`/finance-reports/collections${qs(params)}`),
  });

export const useVoidedPayments = (params?: { from?: string; to?: string }) =>
  useQuery({ queryKey: ["payments", "voided", params], queryFn: () => api.get<any[]>(`/finance-reports/voided${qs(params)}`) });

export const useReceiptSequence = () =>
  useQuery({
    queryKey: ["receipts", "sequence"],
    queryFn: () => api.get<{ ok: boolean; series: Array<{ series: string; count: number; voided: number; first: number; last: number; lastIssued: number; gaps: number[] }> }>(
      "/finance-reports/receipt-sequence",
    ),
  });

export const useApplySurcharges = () =>
  useFinanceMutation((v: { minDaysOverdue: number; amount?: number; percent?: number; organizationId?: number; dryRun: boolean }) =>
    api.post<any>("/finance-reports/surcharges", v),
  );

// ---------------------------------------------------------------- Auditoría
export const useAuditLog = (params?: { entityType?: string; entityId?: number; userId?: number; action?: string; from?: string; to?: string; search?: string; page?: number }) =>
  useQuery({
    queryKey: ["audit", params],
    queryFn: () => api.get<{ logs: AuditLogEntry[]; total: number; totalPages: number }>(`/audit${qs(params)}`),
  });

export const verifyAuditChain = () =>
  api.get<{ ok: boolean; checked: number; brokenAtId?: number; reason?: string }>("/audit/verify");
