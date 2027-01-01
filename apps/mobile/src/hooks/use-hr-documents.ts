import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrFiles } from '@/hooks/use-hr-files';
import { unwrapData } from '@/lib/envelope';
import { NotSentError } from '@/lib/errors';
import { fileNameOf } from '@/lib/hr/document-text';
import type { EmployeeDocument } from '@/lib/hr/document-types';
import { fetchHrFile } from '@/lib/hr/fetch-file';
import type { HrFile } from '@/lib/hr/file-kinds';
import { hrKeys } from '@/lib/hr/hr-keys';
import { isSwitchedOff } from '@/lib/hr/switched-off';

/** The papers in a staff record. All of it needs `employee:private`. */

const FRESH_FOR = 5_000;

/** What is read again after a change: the lists of the documents, the history, and how many end soon. */
export const DOCUMENTS_CHANGED: readonly QueryKey[] = [hrKeys.employees, hrKeys.histories, hrKeys.home];

export const documentsPath = (employeeId: string, id?: string) => `/employees/${encodeURIComponent(employeeId)}/documents${id ? `/${encodeURIComponent(id)}` : ''}`;

async function readDocuments(employeeId: string): Promise<EmployeeDocument[] | null> {
  try {
    return unwrapData<EmployeeDocument[]>((await api.get(documentsPath(employeeId))).data);
  } catch (error) {
    if (isSwitchedOff(error)) return null;
    throw error;
  }
}

/** Newest first, deleted ones last. Null while the company has no documents of employees. */
export function useEmployeeDocuments(employeeId: string, enabled = true) {
  return useQuery({ queryKey: hrKeys.documents(employeeId), enabled, staleTime: FRESH_FOR, queryFn: () => readDocuments(employeeId) });
}

/** One of them as it is now, for "Reload". */
export async function readDocument(employeeId: string, id: string): Promise<EmployeeDocument> {
  const document = (await readDocuments(employeeId))?.find((one) => one.id === id && !one.deleted);
  if (!document) throw new NotSentError('This document is not there any more. Close this and look at the list.');
  return document;
}

/**
 * Opens one on request: the server asks who it is and for the code, and writes down each time. Gives back a picture, which
 * stays in the memory; a PDF opens in the app that the phone has for it.
 */
export function useOpenDocument(employeeId: string) {
  const queryClient = useQueryClient();
  const { making, open } = useHrFiles();
  const readAgain = (queryKey: QueryKey) => void queryClient.invalidateQueries({ queryKey });
  return {
    /** The id of the one that is on its way, or null. */
    opening: making,
    open: (document: EmployeeDocument): Promise<HrFile | null> =>
      open({
        id: document.id,
        failed: 'Could not open the document',
        make: async () => {
          try {
            return await fetchHrFile({ path: `${documentsPath(employeeId, document.id)}/open`, method: 'POST', name: fileNameOf(document) });
          } catch (error) {
            // Somebody may have deleted it or hidden the pay of this person meanwhile, which the record says.
            readAgain(hrKeys.employees);
            throw error;
          } finally {
            readAgain(hrKeys.histories);
          }
        },
      }),
  };
}
