import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useCrmKey } from '../hooks';
import type { LeadForms, Marketplaces, MetaPages, SiteChat, SiteChats, Submission } from '../types';

const get = async <T,>(url: string) => apiData<T>(await api.get(url));
const post = async <T,>(url: string, body?: object) => apiData<T>(await api.post(url, body));

export function useForms() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('forms'), queryFn: () => get<LeadForms>('/crm/forms') });
}

function useWrite<Input, Out = unknown>(write: (input: Input) => Promise<Out>) {
  const client = useQueryClient();
  const key = useCrmKey();
  return useMutation({ mutationFn: write, onSettled: () => client.invalidateQueries({ queryKey: key('forms') }) });
}

export type FormInput = { name: string; shopId: string; sourceKey: string; campaign: string; active: boolean; content: object };
export const useSaveForm = () => useWrite(async ({ id, ...input }: FormInput & { id?: string }) => apiData<{ id: string }>(await (id ? api.put(`/crm/forms/${id}`, input) : api.post('/crm/forms', input))));
export const useFormSecret = () => useWrite((input: { id: string; kind: 'hook' | 'google' }) => post<{ secret: string; path: string }>(`/crm/forms/${input.id}/secret`, { kind: input.kind }));
export const useCodeImage = () => useMutation({ mutationFn: (text: string) => post<{ image: string }>('/crm/form-codes', { text }) });

export function useSiteChats() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('forms', 'chat'), queryFn: () => get<SiteChats>('/crm/site-chats') });
}
export const useSaveSiteChat = () => useWrite(async ({ id, ...box }: Omit<SiteChat, 'id' | 'path' | 'chats'> & { id?: string }) => apiData<{ id: string }>(await (id ? api.put(`/crm/site-chats/${id}`, box) : api.post('/crm/site-chats', box))));

export function useMetaPages() {
  const key = useCrmKey();
  // Under 'forms', so a saved form shows up in the list of each Page.
  return useQuery({ queryKey: key('forms', 'meta'), queryFn: () => get<MetaPages>('/crm/meta-pages') });
}
export const useConnectMeta = () => useWrite((code: string) => post<{ added: number; taken: string[] }>('/crm/meta-pages/connect', { code }));
export const useLinkPage = () => useWrite(async ({ id, formId }: { id: string; formId: string | null }) => apiData<{ id: string }>(await api.put(`/crm/meta-pages/${id}`, { formId })));
export const useRemovePage = () => useWrite(async (id: string) => apiData<{ id: string }>(await api.delete(`/crm/meta-pages/${id}`)));

/** Looked at again by itself: a new key is tried within a minute, and the shop waits to see whether it works. */
export function useMarketplaces() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('forms', 'marketplaces'), queryFn: () => get<Marketplaces>('/crm/marketplaces'), refetchInterval: 30_000 });
}
export type MarketplaceKeys = Record<string, string>;
export const useConnectMarketplace = () => useWrite((input: { marketplace: string; shopId: string; keys?: MarketplaceKeys }) => post<{ id: string; path: string | null }>('/crm/marketplaces', input));
export const useMarketplaceKeys = () => useWrite(async ({ id, keys }: { id: string; keys: MarketplaceKeys | null }) => apiData<{ id: string }>(await (keys ? api.put(`/crm/marketplaces/${id}/keys`, { keys }) : api.delete(`/crm/marketplaces/${id}/keys`))));
export const useMarketplaceAddress = () => useWrite((id: string) => post<{ path: string }>(`/crm/marketplaces/${id}/address`));
export const usePauseMarketplace = () => useWrite(async ({ id, active }: { id: string; active: boolean }) => apiData<{ id: string }>(await api.put(`/crm/marketplaces/${id}`, { active })));
export const useRemoveMarketplace = () => useWrite(async (id: string) => apiData<{ id: string }>(await api.delete(`/crm/marketplaces/${id}`)));

export function useSubmissions(leadId: string, enabled: boolean) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('lead', leadId, 'submissions'), queryFn: () => get<Submission[]>(`/crm/leads/${leadId}/submissions`), enabled });
}

export async function saveFile(leadId: string, file: { id: string; name: string }) {
  const answer = await api.get<Blob>(`/crm/leads/${leadId}/submissions/files/${file.id}`, { responseType: 'blob' });
  const url = URL.createObjectURL(answer.data);
  const link = Object.assign(document.createElement('a'), { href: url, download: file.name });
  link.click();
  URL.revokeObjectURL(url);
}
