import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useCrmKey, useWrite } from '../hooks';
import type { GivenAway, Named, NewTask, Page, Task, TaskChanges, TaskQuery } from '../types';

export function useTasks({ done, ...asked }: TaskQuery, enabled = true) {
  const key = useCrmKey();
  const params = { ...asked, done: done ? 'true' : undefined };
  return useQuery({ queryKey: key('tasks', params), queryFn: async () => apiData<Page<Task>>(await api.get('/crm/tasks', { params })), placeholderData: keepPreviousData, enabled });
}

/** Who of a shop can be given a task or named in a comment. */
export function useStaff(shopId: string | null, enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('staff', shopId), queryFn: async () => apiData<Named[]>(await api.get(`/crm/shops/${shopId}/staff`)), staleTime: 60_000, enabled: enabled && shopId !== null });
}

export const useAddTask = () => useWrite(async (task: NewTask) => apiData<Task>(await api.post('/crm/tasks', task)));
export const useChangeTask = () => useWrite(async ({ id, ...changes }: TaskChanges & { id: string }) => apiData<Task | GivenAway>(await api.patch(`/crm/tasks/${id}`, changes)));
export const useRemoveTask = () => useWrite(async (id: string) => apiData<{ id: string }>(await api.delete(`/crm/tasks/${id}`)));
