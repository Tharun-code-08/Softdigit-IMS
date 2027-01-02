/**
 * What waits on this phone until the server has it, whatever it is: counted for the pages that say so, and put into words. Pure rules,
 * tested in waiting-rules.test.ts; lib/waiting-work has the kinds and reads them.
 */

/** The page that lists it. */
export const NOT_SENT_PAGE = '/sync-status';

/** One thing of any kind. What is finished can stand among them as 'done'. */
export type WaitingRow = {
  /** "person:…": the person is the part before the colon. */
  owner: string;
  /** The company it was made in. Rows of an earlier build have none until their shop is found. */
  companyId?: string;
  state: 'pending' | 'conflict' | 'done';
  /** A send ended without an answer, so the server may have it. */
  unanswered?: boolean;
  /** It is saved there, and waits for its next step. */
  documentId?: string;
};

export type Shown = {
  id: string;
  /** What it is called in a sentence: "document", "documents". */
  one: string;
  many: string;
  /** Where it is seen and settled. Left out: the page "Not sent yet" lists it itself. */
  page?: { label: string; route: string };
};
export type Counted = Shown & { count: number };

export type WaitingWork = {
  /** Of this person in every company, by kind. A kind with nothing is left out, here and in `here`. */
  all: Counted[];
  /** In the company that is open. */
  here: Counted[];
  /** How many wait in other companies: they are sent only while theirs is open. */
  elsewhere: number;
  byCompany: Record<string, number>;
  /** How many of them the server may have already. */
  maybeThere: number;
  /** False: one of the kinds could not be read, so nobody knows whether all was sent. */
  isWhole: boolean;
};

/** `rows`: null when that kind could not be read. */
export type Listed = { kind: Shown; rows: readonly WaitingRow[] | null };

const isOf = (row: WaitingRow, userId: string): boolean => row.owner.startsWith(`${userId}:`);
const counted = (lists: readonly { kind: Shown; rows: readonly WaitingRow[] }[]): Counted[] =>
  lists.flatMap(({ kind: { id, one, many, page }, rows }) => (rows.length === 0 ? [] : [{ id, one, many, ...(page ? { page } : {}), count: rows.length }]));

/** `companyId`: the one that is open. Without one, everything counts as here. */
export function sumUp(listed: readonly Listed[], userId: string, companyId: string | null | undefined): WaitingWork {
  const theirs = listed.map(({ kind, rows }) => ({ kind, rows: (rows ?? []).filter((row) => row.state !== 'done' && isOf(row, userId)) }));
  // One whose company is not known is shown here too, as it can be of this one.
  const isHere = (row: WaitingRow): boolean => !companyId || !row.companyId || row.companyId === companyId;
  const rows = theirs.flatMap((list) => list.rows);
  const byCompany: Record<string, number> = {};
  for (const { companyId: of } of rows) if (of) byCompany[of] = (byCompany[of] ?? 0) + 1;
  return {
    all: counted(theirs),
    here: counted(theirs.map(({ kind, rows: of }) => ({ kind, rows: of.filter(isHere) }))),
    elsewhere: rows.filter((row) => !isHere(row)).length,
    byCompany,
    maybeThere: rows.filter((row) => row.unanswered === true || Boolean(row.documentId)).length,
    isWhole: listed.every((list) => list.rows !== null),
  };
}

export const totalOf = (kinds: readonly Counted[]): number => kinds.reduce((sum, { count }) => sum + count, 0);

/** "2 documents, 1 paper for Ask AI and 3 things from the CRM" */
export function countedText(kinds: readonly Counted[]): string {
  const parts = kinds.map(({ count, one, many }) => `${count} ${count === 1 ? one : many}`);
  return parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** What the page says on top. Null: nothing waits as far as the phone can tell, but not all of it could be read. */
export function waitingText({ here, isWhole }: Pick<WaitingWork, 'here' | 'isWhole'>): string | null {
  if (here.length > 0) return `${countedText(here)} not sent yet.`;
  return isWhole ? 'Everything entered on this phone for this company has been sent.' : null;
}

/** How many wait in the other companies of this person. */
export const elsewhereText = (elsewhere: number): string | null =>
  elsewhere === 0 ? null : `${elsewhere} more ${elsewhere === 1 ? 'is' : 'are'} waiting in another company. Switch to it to send ${elsewhere === 1 ? 'it' : 'them'}.`;
