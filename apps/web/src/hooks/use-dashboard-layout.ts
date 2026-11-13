import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
export type DashboardWidget = { id: string; position: number; pinned: boolean };
export function useDashboardLayout() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['dashboard-layout'], queryFn: async () => (await api.get('/dashboard/layout/resolved')).data });
  const save = useMutation({ mutationFn: async (widgets: DashboardWidget[]) => (await api.put('/dashboard/layout/preferences', { widgets })).data, onSuccess: (data) => queryClient.setQueryData(['dashboard-layout'], data) });
  return { ...query, save, widgets: (query.data?.layout?.widgets ?? []) as DashboardWidget[] };
}
