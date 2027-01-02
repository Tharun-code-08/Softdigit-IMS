import { api } from '@/api/client';
import { NO_SIGNAL_WORDS, NotSentError } from '@/lib/errors';
import { fileOf, nameInHeader, type AppFile } from '@/lib/files/file-kinds';
import { isOnline } from '@/lib/network';

/** The server makes some files only when they are asked for. */
const FILE_MS = 120_000;

export type FileAsked = {
  path: string;
  /** Left out: GET. */
  method?: 'POST';
  params?: object;
  body?: object;
  /** With its ending. Left out: the name the server gives it. */
  name?: string;
  /** Its name when that of the server cannot be read. */
  otherwise?: string;
};

/**
 * A file of the server, as bytes in the memory, and nothing of it is kept. It goes through the API client, so a step that asks who
 * it is or for the code works as with every other request, and a refusal has the words of the server.
 */
export async function fetchFile({ path, method, params, body, name, otherwise }: FileAsked): Promise<AppFile> {
  if (!isOnline()) throw new NotSentError(NO_SIGNAL_WORDS);
  const { data, headers } = await api.request<ArrayBuffer>({ url: path, method: method ?? 'GET', params, data: method ? body ?? {} : undefined, responseType: 'arraybuffer', timeout: FILE_MS });
  return fileOf(name ?? nameInHeader(headers['content-disposition']) ?? otherwise ?? 'file', new Uint8Array(data));
}
