import { api } from '@/api/client';
import { NO_SIGNAL_WORDS, NotSentError } from '@/lib/errors';
import { fileOf, nameInHeader, type HrFile } from '@/lib/hr/file-kinds';
import { isOnline } from '@/lib/network';
import { nextPageAt, pageQuery, readPage, type ListPage, type PageAt } from '@/lib/paged';

/** What is asked for to make a file. Nothing of it is kept in the memory of the app. */

/** The server makes some files only when they are asked for. */
const FILE_MS = 120_000;
/** The most the lists of HR send at a time. */
const MOST = 100;

export type HrFileAsked = {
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
 * A file that the HR server makes, as bytes in the memory. It goes through the API client, so a step that asks who it is or
 * for the code works as with every other request, and a refusal has the words of the server.
 */
export async function fetchHrFile({ path, method, params, body, name, otherwise }: HrFileAsked): Promise<HrFile> {
  if (!isOnline()) throw new NotSentError(NO_SIGNAL_WORDS);
  const { data, headers } = await api.request<ArrayBuffer>({ url: path, method: method ?? 'GET', params, data: method ? body ?? {} : undefined, responseType: 'arraybuffer', timeout: FILE_MS });
  return fileOf(name ?? nameInHeader(headers['content-disposition']) ?? otherwise ?? 'file', new Uint8Array(data));
}

/** Everybody or everything that the search and the filters find, not only the rows that a page has loaded so far. */
export async function fetchEveryRow<T>(path: string, params: object): Promise<T[]> {
  const rows: T[] = [];
  const asked: PageAt[] = [];
  let at: PageAt = null;
  do {
    asked.push(at);
    const answer: unknown = (await api.get(path, { params: { ...params, take: MOST, ...pageQuery(at) } })).data;
    const page: ListPage<T> = readPage(answer, (raw) => raw as T, at);
    rows.push(...page.items);
    at = nextPageAt(page, asked) ?? null;
  } while (at !== null);
  return rows;
}
