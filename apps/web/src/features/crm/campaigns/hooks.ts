import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useCrmKey } from '../hooks';
import type { Campaign, CampaignInput, Channel, Choices, Count, Definition, Preview, Result, Segment, SegmentInput } from './types';

const get = async <T,>(url: string, params?: object) => apiData<T>(await api.get(url, params ? { params } : undefined));
const LIVE_MS = 30_000;

function useRead<T>(name: string, url: string, params?: object, more: { enabled?: boolean; retry?: boolean; refetchInterval?: number | false } = {}) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('campaigns', name, url, JSON.stringify(params ?? {})), queryFn: () => get<T>(url, params), ...more });
}
function useWrite<I, O>(send: (input: I) => Promise<O>) {
  const client = useQueryClient();
  const key = useCrmKey();
  return useMutation({ mutationFn: send, onSuccess: () => client.invalidateQueries({ queryKey: key('campaigns') }) });
}

export const useSegments = () => useRead<Segment[]>('segments', '/crm/segments');
export const useChoices = (shopId: string) => useRead<Choices>('choices', '/crm/segments/choices', { shopId }, { enabled: shopId !== '' });
export const useCount = () => useMutation({ mutationFn: async (input: { shopId: string; definition: Definition; channel?: Channel }) => apiData<Count>(await api.post('/crm/segments/count', input)) });
export const useSaveSegment = () => useWrite(async ({ id, ...body }: SegmentInput) => apiData<Segment>(await (id ? api.patch(`/crm/segments/${id}`, body) : api.post('/crm/segments', body))));
export const useRemoveSegment = () => useWrite(async (id: string) => apiData(await api.delete(`/crm/segments/${id}`)));

/** Read again while one is being sent: it can finish, or be stopped by WhatsApp, while somebody looks. */
export function useCampaigns() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('campaigns', 'list'), queryFn: () => get<Campaign[]>('/crm/campaigns'), refetchInterval: ({ state }) => (state.data?.some((one) => one.state === 'RUNNING' || one.state === 'SCHEDULED') ? LIVE_MS : false) });
}
export const useSaveCampaign = () => useWrite(async ({ id, ...body }: CampaignInput) => apiData<Campaign>(await (id ? api.patch(`/crm/campaigns/${id}`, body) : api.post('/crm/campaigns', body))));
export const useRemoveCampaign = () => useWrite(async (id: string) => apiData(await api.delete(`/crm/campaigns/${id}`)));
export const usePreview = (id: string) => useRead<Preview>('preview', `/crm/campaigns/${id}/preview`, undefined, { retry: false });
export const useResult = (id: string, running: boolean) => useRead<Result>('result', `/crm/campaigns/${id}/result`, undefined, { refetchInterval: running ? LIVE_MS : false });
export const useCampaignAction = (id: string) => useWrite(async ({ action, body }: { action: 'approve' | 'stop' | 'restart'; body?: object }) => apiData<Campaign>(await api.post(`/crm/campaigns/${id}/${action}`, body ?? {})));
