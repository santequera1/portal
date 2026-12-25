import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/services/api';
import type { Fee, FeeType, Payment } from '@/types';

interface FeesResponse {
  fees: Fee[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface FinanceSummary {
  monthlyIncome: number;
  monthlyExpense: number;
  pendingFees: number;
  overdueFees: number;
  incomeGrowth: number;
}

export function useFees(params?: { studentId?: number; classId?: number; status?: string; page?: number; organizationId?: number; search?: string }, enabled = true) {
  const qs = new URLSearchParams();
  if (params?.studentId) qs.set('studentId', String(params.studentId));
  if (params?.classId) qs.set('classId', String(params.classId));
  if (params?.status) qs.set('status', params.status);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.organizationId) qs.set('organizationId', String(params.organizationId));
  if (params?.search) qs.set('search', params.search);

  return useQuery({
    queryKey: ['fees', params],
    queryFn: () => api.get<FeesResponse>(`/fees?${qs}`),
    enabled,
  });
}

export function useCreateFee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, any>) => api.post<Fee>('/fees', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fees'] });
      qc.invalidateQueries({ queryKey: ['student'] });
      qc.invalidateQueries({ queryKey: ['students'] });
      qc.invalidateQueries({ queryKey: ['finance-summary'] });
    },
  });
}

export function useFinanceSummary(organizationId?: number) {
  const qs = new URLSearchParams();
  if (organizationId) qs.set('organizationId', String(organizationId));

  return useQuery({
    queryKey: ['finance-summary', organizationId],
    queryFn: () => api.get<FinanceSummary>(`/fees/summary?${qs}`),
  });
}

export function useFeeTypes(enabled = true) {
  return useQuery({
    queryKey: ['fee-types'],
    queryFn: () => api.get<FeeType[]>('/fees/types'),
    enabled,
  });
}

export function useCreateFeeType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string }) => api.post<FeeType>('/fees/types', data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fee-types'] }),
  });
}

export function useDeleteFeeType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/fees/types/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fee-types'] }),
  });
}

export function useUpdateFee() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ feeId, ...data }: { feeId: number; amount?: number; dueDate?: string; description?: string; feeTypeId?: number }) =>
      api.put<Fee>(`/fees/${feeId}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fees'] });
      qc.invalidateQueries({ queryKey: ['student'] });
      qc.invalidateQueries({ queryKey: ['students'] });
      qc.invalidateQueries({ queryKey: ['finance-summary'] });
    },
  });
}


// Cuotas y recibos no se eliminan: ver solicitudes de anulación en useFinanceOps.
