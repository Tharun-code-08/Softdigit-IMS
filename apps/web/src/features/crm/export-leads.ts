import { api } from '@/api/client';
import { getApiErrorMessage, readApiErrorFromBlob } from '@/lib/api-error';
import { filterParams } from './hooks';
import type { LeadFilters } from './types';

/** Saves the filtered list as the CSV file the server makes. Throws an Error with words for the person. */
export async function exportLeads(filters: LeadFilters): Promise<void> {
  let file: Blob;
  try {
    file = (await api.get('/crm/leads/export', { params: filterParams(filters), responseType: 'blob' })).data as Blob;
  } catch (error) {
    // The refusal arrives as a file too.
    const { data, status } = (error as { response?: { data?: unknown; status?: number } }).response ?? {};
    throw new Error(data instanceof Blob ? await readApiErrorFromBlob(data, status, 'Could not export the leads') : getApiErrorMessage(error, 'Could not export the leads'), { cause: error });
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'leads.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
