import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { editIn, mergeKnown, useOptimisticMutation } from '@/lib/optimistic';

const BASE = '/settings/email-notifications/workspace-address';

export type WorkspaceMailAddress = {
  id: string;
  name: string;
  /** name@domain; null when the mail domain is not configured on the server. */
  email: string | null;
  displayName: string;
  forwardToEmail: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'RELEASED';
  useForSending: boolean;
  suspendedReason: string | null;
  createdAt: string;
};

export type WorkspaceMailOverview = {
  /** False when the server has no mail domain for workspace addresses: the card is hidden. */
  available: boolean;
  domain: string | null;
  planAllowed: boolean;
  requiredPlan: string;
  canClaim: boolean;
  dailyCap: number;
  sentToday: number;
  suggestion: string;
  defaultForwardTo: string;
  address: WorkspaceMailAddress | null;
};

export type WorkspaceMailAvailability = { name: string; available: boolean; message: string | null };

const keys = {
  overview: ['workspace-mail'] as const,
  availability: (name: string) => ['workspace-mail', 'availability', name] as const,
};

export function useWorkspaceMail() {
  return useQuery({
    queryKey: keys.overview,
    queryFn: async () => apiData<WorkspaceMailOverview>(await api.get(BASE)),
  });
}

/** Whether `name` can be claimed; asked only once the name is long enough to be one. */
export function useWorkspaceMailAvailability(name: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.availability(name),
    queryFn: async () => apiData<WorkspaceMailAvailability>(await api.get(`${BASE}/availability`, { params: { name } })),
    enabled: enabled && name.length >= 3,
    staleTime: 15_000,
  });
}

export function useClaimWorkspaceMail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { name: string; displayName?: string; forwardToEmail?: string }) =>
      apiData<WorkspaceMailAddress>(await api.post(BASE, payload)),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.overview }),
  });
}

export function useUpdateWorkspaceMail() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (payload: { displayName?: string; forwardToEmail?: string; useForSending?: boolean }) =>
      apiData<WorkspaceMailAddress>(await api.patch(BASE, payload)),
    // Only the switch: the name and forwarding boxes follow the saved values, so a refused save would clear what was typed.
    optimistic: ({ useForSending }) =>
      editIn<WorkspaceMailOverview>(keys.overview, (data) => ({ ...data, address: data.address && mergeKnown(data.address, { useForSending }) }), true),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.overview }),
  });
}
