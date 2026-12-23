import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { editIn, useOptimisticMutation } from '@/lib/optimistic';
export type DashboardWidget = { id: string; position: number; pinned: boolean };
export function useDashboardLayout() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['dashboard-layout'], queryFn: async () => (await api.get('/dashboard/layout/resolved')).data });
  const save = useOptimisticMutation({ mutationFn: async (widgets: DashboardWidget[]) => (await api.put('/dashboard/layout/preferences', { widgets })).data, optimistic: (widgets) => editIn<{ layout?: object }>(['dashboard-layout'], (data) => ({ ...data, layout: { ...data.layout, widgets } })), onSuccess: (data) => queryClient.setQueryData(['dashboard-layout'], data) });
  return { ...query, save, widgets: (query.data?.layout?.widgets ?? []) as DashboardWidget[] };
}
