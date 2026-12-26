import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { readApiErrorFromBlob } from '@/lib/api-error';

export type ImportProblem = { column: string | null; code: string; text: string; kind: 'ERROR' | 'WARNING' };
/** `row` as Excel counts it. */
export type ImportRow = { row: number; name: string | null; employeeCode: string | null; problems: ImportProblem[] };
export type CheckedFile = {
  /** Names this file and this result. It goes back with the save. */
  checked: string;
  people: number;
  errors: number;
  warnings: number;
  /** Every row, in the order of the file. */
  rows: ImportRow[];
};
export type CheckedImport = CheckedFile & { newDepartments: string[] };
export type SavedImport = { people: number; departments: number; firstCode: string; lastCode: string };
/** `key` is made once for each checked file, so pressing Save twice saves it once. */
export type SaveImport = { file: File; checked: string; key: string };

const PATH = '/employee-import';

/** The Excel file to fill in, with the shops and departments of the company. */
export const fetchImportTemplate = () => fetchTemplate(PATH);

/** `path`: the address of a list from Excel. Below it stand template, check and save. `params`: what the list is about. */
export async function fetchTemplate(path: string, params?: Record<string, string>): Promise<Blob> {
  try {
    return (await api.get(`${path}/template`, { responseType: 'blob', ...(params && { params }) })).data as Blob;
  } catch (error: unknown) {
    // The words of a refusal come as a file too.
    const { data, status } = (error as { response?: { data?: unknown; status?: number } }).response ?? {};
    throw data instanceof Blob ? new Error(await readApiErrorFromBlob(data, status, 'Could not get the template')) : error;
  }
}

/** The names and numbers of the file are for this page only, and nothing of them stays behind it. Without a connection a request fails at once, and none waits to go out later. */
const FOR_THIS_PAGE = { gcTime: 0, networkMode: 'always' as const };

/** Every problem of every row. Changes nothing. `about` goes with the file. */
export const useCheckFile = <Checked extends CheckedFile>(path: string, about?: Record<string, string>) =>
  useMutation({ ...FOR_THIS_PAGE, mutationFn: async (file: File) => apiData(await api.post(`${path}/check`, formOf({ ...about, file }))) as Checked });
export const useCheckImport = () => useCheckFile<CheckedImport>(PATH);

/** The file goes a second time, because the server keeps nothing between the check and the save. `reloaded`: what is read again after it. */
export function useSaveFile<Saved>(path: string, reloaded: readonly string[], about?: Record<string, string>) {
  const qc = useQueryClient();
  return useMutation({
    ...FOR_THIS_PAGE,
    mutationFn: async (input: SaveImport) => apiData(await api.post(`${path}/save`, formOf({ ...about, ...input }))) as Saved,
    onSuccess: () => { for (const root of reloaded) void qc.invalidateQueries({ queryKey: [root] }); },
  });
}
/** People who are new stand in all of these from now on. */
export const useSaveImport = () => useSaveFile<SavedImport>(PATH, ['employees', 'hr-history', 'staff-logins', 'roster', 'attendance', 'hr-leave']);

/** The new result that comes with a refusal, when something changed here between the check and the save. */
export const checkedAgain = (error: unknown) => (error as { response?: { data?: { error?: { details?: { checked?: CheckedImport } } } } }).response?.data?.error?.details?.checked;

/** A browser cannot send a file that was saved again, moved or deleted since it was chosen. It then looks as if the server did not answer. */
export async function wasChanged(error: unknown, file: File): Promise<boolean> {
  if ((error as { response?: unknown }).response) return false;
  try {
    await file.arrayBuffer();
    return false;
  } catch {
    return true;
  }
}

function formOf({ file, ...fields }: { file: File } & Record<string, string | File>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append('file', file);
  return form;
}
