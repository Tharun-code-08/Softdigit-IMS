import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { isOff } from './use-employee-job';

export type DocumentKind = 'ID_PROOF' | 'ADDRESS_PROOF' | 'BANK_PROOF' | 'APPOINTMENT_LETTER' | 'CONTRACT' | 'CERTIFICATE' | 'NOTICE_SIGNED' | 'BANK_YES_SIGNED' | 'OTHER';
export type EmployeeDocument = {
  id: string;
  /** Goes up with every change. Every change sends the one it was opened with. */
  version: number;
  kind: DocumentKind;
  /** Empty after deleting, because it can hold a name or a number. */
  title: string | null;
  /** A day, YYYY-MM-DD. */
  endsOn: string | null;
  type: 'PDF' | 'JPEG' | 'PNG';
  size: number;
  addedBy: string | null;
  /** A moment, not a day. */
  addedAt: string;
  deleted: { by: string | null; at: string; reason: string } | null;
};
export type NewDocument = {
  file: File;
  kind: DocumentKind;
  title?: string;
  endsOn?: string;
  aadhaarCovered?: boolean;
  /** The same one again gives the document that is there, so sending twice adds one. */
  key: string;
};
type Opened = { id: string; version: number };

const ROOT = 'hr-documents';
const keyOf = (employeeId: string) => [ROOT, employeeId] as const;
const path = (employeeId: string, id?: string) => `/employees/${employeeId}/documents${id ? `/${id}` : ''}`;

/** Newest first, deleted ones last. Null while the company has no documents of employees. Needs `employee:private`. */
export function useEmployeeDocuments(employeeId: string, enabled = true) {
  const query = useQuery({
    queryKey: keyOf(employeeId),
    queryFn: async () => {
      try {
        return apiData(await api.get(path(employeeId))) as EmployeeDocument[];
      } catch (error) {
        if (isOff(error)) return null;
        throw error;
      }
    },
    enabled: enabled && !!employeeId,
  });
  // A failed refresh keeps what is shown, and the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

function useReload(employeeId: string) {
  const qc = useQueryClient();
  return (_result?: unknown, refusal?: unknown) => {
    void qc.invalidateQueries({ queryKey: keyOf(employeeId) });
    void qc.invalidateQueries({ queryKey: ['hr-history'] });
    // Somebody may have hidden this person meanwhile, which the record says.
    if (refusal) void qc.invalidateQueries({ queryKey: ['employees'] });
  };
}

function useDocumentMutation<Input>(employeeId: string, work: (input: Input) => Promise<{ data: unknown }>) {
  return useMutation({ mutationFn: async (input: Input) => apiData(await work(input)) as EmployeeDocument, onSettled: useReload(employeeId) });
}

export const useAddDocument = (employeeId: string) =>
  useDocumentMutation(employeeId, ({ file, ...fields }: NewDocument) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) if (value !== undefined) form.append(name, String(value));
    form.append('file', file);
    return api.post(path(employeeId), form);
  });

export const useChangeDocument = (employeeId: string) =>
  useDocumentMutation(employeeId, ({ id, ...change }: Opened & { title: string | null; endsOn: string | null }) => api.patch(path(employeeId, id), change));

export const useDeleteDocument = (employeeId: string) =>
  useDocumentMutation(employeeId, ({ id, ...why }: Opened & { reason: string }) => api.post(`${path(employeeId, id)}/delete`, why));

/**
 * The file, on request only: it asks for a fresh code and the server records each time. It is never kept in the query
 * cache, nor loaded ahead.
 */
export function useOpenDocument(employeeId: string) {
  const reload = useReload(employeeId);
  return async (id: string): Promise<Blob> => {
    try {
      const { data } = await api.post(`${path(employeeId, id)}/open`, {}, { responseType: 'blob' });
      reload();
      return data as Blob;
    } catch (error) {
      reload(undefined, error);
      throw error;
    }
  };
}
