import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import type { ApplicationStatus, DocStatus } from "@/lib/enrollment";

export interface ApplicationRow {
  id: number;
  number: string;
  organizationId: number;
  organization: { name: string };
  className: string | null;
  firstName: string;
  lastName: string;
  docType: string;
  docNumber: string;
  isMinor: boolean;
  phone: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
  status: ApplicationStatus;
  source: string;
  createdAt: string;
  submittedAt: string | null;
  docs: { total: number; pending: number; approved: number; rejected: number };
  existingStudent: { id: number; admissionNo: string } | null;
  possibleDuplicate: boolean;
}

export interface StudentDocumentRow {
  id: number;
  requirementCode: string;
  requirementName: string;
  version: number;
  status: DocStatus;
  fileName: string;
  mimeType: string;
  size: number;
  rejectionCode: string | null;
  rejectionNote: string | null;
  reviewedAt: string | null;
  uploadedById: number | null;
  createdAt: string;
}

export interface ApplicationDetail extends Omit<ApplicationRow, "docs" | "existingStudent" | "possibleDuplicate"> {
  sedeId: number | null;
  targetClassId: number;
  academicSessionId: number | null;
  semester: number | null;
  birthDate: string | null;
  gender: string | null;
  email: string | null;
  guardianDocType: string | null;
  guardianDoc: string | null;
  guardianEmail: string | null;
  guardianRelationship: string | null;
  data: { address?: string | null; birthPlace?: string | null; eps?: string | null };
  correctionNote: string | null;
  decisionReason: string | null;
  studentId: number | null;
  enrollmentId: number | null;
  targetClass: { id: number; name: string; category: string; periodType: string; totalSemesters: number | null } | null;
  sede: { id: number; name: string } | null;
  session: { id: number; name: string } | null;
  documents: StudentDocumentRow[];
  acceptances: Array<{ id: number; acceptedName: string; acceptedDoc: string; onBehalf: string; ip: string | null; createdAt: string; legalVersion: { version: string; title: string } }>;
  requirements: Array<{ code: string; name: string; description: string | null; required: boolean; current: StudentDocumentRow | null }>;
  existingStudent: { id: number; name: string; lastName: string | null; admissionNo: string } | null;
  otherApplications: Array<{ id: number; number: string; status: ApplicationStatus; createdAt: string }>;
  history: Array<{ id: number; createdAt: string; userName: string | null; action: string; summary: string }>;
  rejectionReasons: Record<string, string>;
}

export interface RegistrationConfigOrg {
  id: number;
  name: string;
  code: string;
  registrationOpen: boolean;
  requirements: Array<{ id: number; code: string; name: string; description: string | null; required: boolean; appliesTo: "ALL" | "MINOR" | "ADULT"; sortOrder: number; active: boolean }>;
  legal: { id: number; version: string; title: string; text: string; createdAt: string } | null;
}

export const useApplications = (f: { status?: string; organizationId?: number | null; q?: string }) =>
  useQuery({
    queryKey: ["applications", "list", f],
    queryFn: () => {
      const p = new URLSearchParams();
      if (f.status) p.set("status", f.status);
      if (f.organizationId) p.set("organizationId", String(f.organizationId));
      if (f.q) p.set("q", f.q);
      return api.get<{ counts: Record<string, number>; applications: ApplicationRow[] }>(`/applications?${p}`);
    },
  });

export const useApplication = (id: number | null) =>
  useQuery({ queryKey: ["applications", "detail", id], queryFn: () => api.get<ApplicationDetail>(`/applications/${id}`), enabled: !!id });

export const useApplicationsPending = (enabled: boolean) =>
  useQuery({ queryKey: ["applications", "pending-count"], queryFn: () => api.get<{ pending: number }>("/applications/pending-count"), enabled, refetchInterval: 60_000 });

export const useRegistrationConfig = (enabled: boolean) =>
  useQuery({ queryKey: ["applications", "config"], queryFn: () => api.get<RegistrationConfigOrg[]>("/applications/config"), enabled });

export const useStudentDocuments = (studentId: number | null, enabled: boolean) =>
  useQuery({ queryKey: ["applications", "student-docs", studentId], queryFn: () => api.get<StudentDocumentRow[]>(`/applications/student-documents/${studentId}`), enabled: enabled && !!studentId });

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["applications"] });
}

export function useReviewDocument() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: ({ docId, decision, code, note }: { docId: number; decision: "approve" | "reject"; code?: string; note?: string }) =>
      api.post<{ applicationStatus: ApplicationStatus }>(`/applications/documents/${docId}/${decision}`, { code, note }),
    onSuccess: done,
  });
}

export function useApplicationAction() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: ({ id, action, text }: { id: number; action: "correction" | "reject" | "submit"; text?: string }) =>
      api.post(`/applications/${id}/${action}`, action === "correction" ? { note: text } : action === "reject" ? { reason: text } : {}),
    onSuccess: done,
  });
}

export function useSetRegistrationOpen() {
  const done = useInvalidate();
  return useMutation({ mutationFn: (b: { organizationId: number; open: boolean }) => api.put("/applications/config/open", b), onSuccess: done });
}

export function useSaveRequirement() {
  const done = useInvalidate();
  return useMutation({ mutationFn: (b: Record<string, unknown>) => api.post("/applications/config/requirements", b), onSuccess: done });
}

export function useNewLegalVersion() {
  const done = useInvalidate();
  return useMutation({ mutationFn: (b: { organizationId: number; title: string; text: string }) => api.post("/applications/config/legal", b), onSuccess: done });
}
