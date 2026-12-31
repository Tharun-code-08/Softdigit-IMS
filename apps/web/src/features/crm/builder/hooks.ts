import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage, readApiErrorFromBlob } from '@/lib/api-error';
import { useCrmKey } from '../hooks';
import type { Named } from '../types';
import type { BuilderField, Dataset, Definition, Format, SavedReport, SaveInput, Worked } from './types';

const BASE = '/crm/saved-reports';
const get = async <T,>(url: string, params?: object) => apiData<T>(await api.get(url, params ? { params } : undefined));

export function useSaved(dashboard = false, enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('saved-reports', dashboard), queryFn: () => get<SavedReport[]>(BASE, dashboard ? { dashboard: 'true' } : undefined), enabled });
}

export function useBuilderFields(dataset: Dataset) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('saved-report-fields', dataset), queryFn: () => get<BuilderField[]>(`${BASE}/fields`, { dataset }), staleTime: 60_000 });
}

export function useRecipients(enabled: boolean) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('saved-report-people'), queryFn: () => get<Named[]>(`${BASE}/recipients`), enabled });
}

export function useWorked(id: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('saved-report-run', id), queryFn: () => get<Worked>(`${BASE}/${id}/run`), retry: false });
}

export const usePreview = () => useMutation({ mutationFn: async (definition: Definition) => apiData<Worked>(await api.post(`${BASE}/preview`, { definition })) });

/** After a change, every report is read again: its figures and its boxes may differ. */
function useWrite<I, O>(send: (input: I) => Promise<O>) {
  const client = useQueryClient();
  const key = useCrmKey();
  return useMutation({ mutationFn: send, onSuccess: () => client.invalidateQueries({ queryKey: key() }) });
}

export const useSaveReport = () => useWrite(async ({ id, ...input }: SaveInput) => apiData<SavedReport>(await (id ? api.patch(`${BASE}/${id}`, input) : api.post(BASE, input))));
export const useRemoveReport = () => useWrite(async (id: string) => apiData(await api.delete(`${BASE}/${id}`)));

/** Saves a report as a file the server makes. Throws an Error with words for the person. */
export async function downloadReport(report: { id: string; name: string }, format: Format): Promise<void> {
  let file: Blob;
  try {
    file = (await api.get(`${BASE}/${report.id}/export`, { params: { format }, responseType: 'blob' })).data as Blob;
  } catch (error) {
    // The refusal arrives as a file too.
    const { data, status } = (error as { response?: { data?: unknown; status?: number } }).response ?? {};
    throw new Error(data instanceof Blob ? await readApiErrorFromBlob(data, status, 'Could not download the report') : getApiErrorMessage(error, 'Could not download the report'), { cause: error });
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = `${report.name}.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
