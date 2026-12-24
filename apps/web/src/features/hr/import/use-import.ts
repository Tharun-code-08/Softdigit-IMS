import { useMutation, useQueryClient } from '@tanstack/react-query';
import { latency } from '../api/hr-api';
import * as server from './import-stand-in';
import type { SaveImport } from './import-types';

/*
  Adding people from Excel. To connect it, put the calls named in the comments in place of the stand-in and move this
  file to `@/hooks`.
*/
const moment = () => new Promise((resolve) => setTimeout(resolve, latency.save));

/** GET /employee-import/template */
export const downloadTemplate = () => server.importTemplate();

/** POST /employee-import/check, as multipart. Changes nothing. */
export const useCheckImport = () => useMutation({ mutationFn: async (file: File) => { await moment(); return server.checkImport(file); } });

/** POST /employee-import/save, as multipart. The file goes a second time, because nothing is stored in between. */
export function useSaveImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: SaveImport) => { await moment(); return server.saveImport(input); },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['hr'] }),
  });
}
