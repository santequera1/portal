import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import type { ClosingStatus, Enrollment, EnrollmentOptions, PendingRow, PeriodInfo, Suggestion } from "@/lib/enrollment";

const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const useEnrollmentOptions = (enabled = true) =>
  useQuery({ queryKey: ["enrollments", "options"], queryFn: () => api.get<EnrollmentOptions>("/enrollments/options"), enabled, staleTime: 60_000 });

export const useEnrollmentList = (f: { sessionId?: number | null; classId?: number | null; status?: string; q?: string }, enabled = true) =>
  useQuery({ queryKey: ["enrollments", "list", f], queryFn: () => api.get<Enrollment[]>(`/enrollments${qs(f)}`), enabled: enabled && !!f.sessionId });

export const usePendingEnrollments = (sessionId: number | null) =>
  useQuery({ queryKey: ["enrollments", "pending", sessionId], queryFn: () => api.get<PendingRow[]>(`/enrollments/pending?sessionId=${sessionId}`), enabled: !!sessionId });

export const useEnrollmentSuggestion = (studentId: number | null, sessionId: number | null) =>
  useQuery({
    queryKey: ["enrollments", "suggest", studentId, sessionId],
    queryFn: () => api.get<{ last: Enrollment | null; suggestion: Suggestion }>(`/enrollments/suggest?studentId=${studentId}&sessionId=${sessionId}`),
    enabled: !!studentId && !!sessionId,
  });

export const useStudentEnrollments = (studentId: number | null) =>
  useQuery({ queryKey: ["enrollments", "student", studentId], queryFn: () => api.get<Enrollment[]>(`/enrollments/student/${studentId}`), enabled: !!studentId });

export const usePeriods = (enabled = true) =>
  useQuery({ queryKey: ["enrollments", "periods"], queryFn: () => api.get<Array<PeriodInfo & { counts: Record<string, number> }>>("/enrollments/periods"), enabled });

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["enrollments"] });
    qc.invalidateQueries({ queryKey: ["students"] });
    qc.invalidateQueries({ queryKey: ["student"] });
    qc.invalidateQueries({ queryKey: ["fees"] });
    qc.invalidateQueries({ queryKey: ["applications"] });
    qc.invalidateQueries({ queryKey: ["statement"] });
  };
}

export interface CreateEnrollmentBody {
  studentId?: number | null;
  applicationId?: number | null;
  newStudent?: Record<string, unknown> | null;
  academicSessionId: number;
  classId: number;
  sectionId: number;
  sedeId?: number | null;
  semester?: number | null;
  previousOutcome?: ClosingStatus;
  payment?: { paymentPlanId?: number | null; enrollmentFee: number; tuitionAmount: number; installments: number; firstDueDate: string; tuitionStartDate?: string | null } | null;
  notes?: string | null;
}

export function useCreateEnrollment() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (body: CreateEnrollmentBody) => api.post<{ enrollment: Enrollment; studentId: number; createdStudent: boolean; feesCreated: number }>("/enrollments", body),
    onSuccess: done,
  });
}

export function useEnrollmentStatus() {
  const done = useInvalidate();
  return useMutation({ mutationFn: ({ id, status, reason }: { id: number; status: string; reason: string }) => api.post(`/enrollments/${id}/status`, { status, reason }), onSuccess: done });
}

export function useVoidEnrollmentRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => api.post<{ message: string }>(`/enrollments/${id}/void-request`, { reason }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["approvals"] }),
  });
}

export function useCreatePeriod() {
  const done = useInvalidate();
  return useMutation({ mutationFn: (body: { organizationId: number; name: string; type: string; startDate: string; endDate: string }) => api.post("/enrollments/periods", body), onSuccess: done });
}

export function useUpdateClassPeriod() {
  const done = useInvalidate();
  return useMutation({ mutationFn: ({ id, ...body }: { id: number; periodType: string; totalSemesters: number | null; enrollmentFee?: number | null; tuitionAmount?: number | null; installments?: number | null }) => api.put(`/enrollments/classes/${id}`, body), onSuccess: done });
}
