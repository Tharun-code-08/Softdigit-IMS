import { api } from '@/api/client';
import { getApiErrorMessage, readApiErrorFromBlob } from '@/lib/api-error';

/** Saves the CSV file the server makes of a list. Throws an Error with words for the person. */
export async function saveCsv(url: string, params: object, fileName: string, problem: string): Promise<void> {
  let file: Blob;
  try {
    file = (await api.get(url, { params, responseType: 'blob' })).data as Blob;
  } catch (error) {
    // The refusal arrives as a file too.
    const { data, status } = (error as { response?: { data?: unknown; status?: number } }).response ?? {};
    throw new Error(data instanceof Blob ? await readApiErrorFromBlob(data, status, problem) : getApiErrorMessage(error, problem), { cause: error });
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
