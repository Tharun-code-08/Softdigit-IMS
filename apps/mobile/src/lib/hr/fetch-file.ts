import { api } from '@/api/client';
import { nextPageAt, pageQuery, readPage, type ListPage, type PageAt } from '@/lib/paged';

/** What is asked for to make a file. Nothing of it is kept in the memory of the app. */
export { fetchFile as fetchHrFile, type FileAsked as HrFileAsked } from '@/lib/files/fetch-file';

/** The most the lists of HR send at a time. */
const MOST = 100;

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
