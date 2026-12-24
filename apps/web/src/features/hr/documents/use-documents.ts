import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { read, save } from '../api/stand-in';
import * as server from './document-stand-in';
import type { NewDocument } from './document-types';

/*
  The documents of one person. To connect them, put the calls named in the comments in place of the stand-in and move this
  file to `@/hooks`.
*/
const key = (employeeId: string) => ['hr', 'documents', employeeId] as const;

/** GET /employees/:id/documents */
export const useDocuments = (employeeId: string) => useQuery({ queryKey: key(employeeId), queryFn: () => read(() => server.listDocuments(employeeId)), retry: false });

function useDocumentMutation<T>(employeeId: string, work: (input: T) => unknown) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: (input: T) => save(() => work(input)), onSettled: () => queryClient.invalidateQueries({ queryKey: key(employeeId) }) });
}

/** POST /employees/:id/documents, as multipart */
export const useAddDocument = (employeeId: string) => useDocumentMutation(employeeId, (input: NewDocument) => server.addDocument(employeeId, input));
/** PATCH /employees/:id/documents/:documentId */
export const useChangeDocument = (employeeId: string) =>
  useDocumentMutation(employeeId, ({ id, ...change }: { id: string; version: number; title: string | null; endsOn: string | null }) => server.changeDocument(employeeId, id, change));
/** POST /employees/:id/documents/:documentId/delete */
export const useDeleteDocument = (employeeId: string) => useDocumentMutation(employeeId, ({ id, version, reason }: { id: string; version: number; reason: string }) => server.deleteDocument(employeeId, id, reason, version));

/** POST /employees/:id/documents/:documentId/open. It asks for a fresh code and is recorded, so nothing is kept or loaded ahead. */
export const openDocument = async (employeeId: string, id: string): Promise<Blob> => server.openDocument(employeeId, id);
