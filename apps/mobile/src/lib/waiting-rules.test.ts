import { describe, expect, it } from 'vitest';
import { countedText, elsewhereText, sumUp, totalOf, waitingText, type Listed, type Shown, type WaitingRow } from './waiting-rules';

const DOCUMENTS: Shown = { id: 'documents', one: 'document', many: 'documents' };
const CRM: Shown = { id: 'crm', one: 'thing from the CRM', many: 'things from the CRM' };
const PAPERS: Shown = { id: 'papers', one: 'paper for Ask AI', many: 'papers for Ask AI', page: { label: 'Open Ask AI', route: '/assistant' } };
const row = (owner: string, companyId: string | undefined, more: Partial<WaitingRow> = {}): WaitingRow => ({ owner, companyId, state: 'pending', ...more });
const count = (kinds: readonly { id: string; count: number }[]) => Object.fromEntries(kinds.map(({ id, count: many }) => [id, many]));

/** Ravi is u1. A is open. */
const listed: Listed[] = [
  {
    kind: DOCUMENTS,
    rows: [
      row('u1:s1', 'A', { unanswered: true }),
      row('u1:s1', 'A', { state: 'conflict' }),
      row('u1:s1', 'A', { state: 'done', documentId: 'd1' }),
      row('u1:s2', 'B', { documentId: 'd2' }),
      row('u2:s1', 'A'),
      // Of an earlier build, which did not note the company.
      row('u1:s1', undefined),
    ],
  },
  { kind: CRM, rows: [row('u1:B', 'B', { state: 'conflict' }), row('u1:A', 'A'), row('u2:A', 'A')] },
  { kind: PAPERS, rows: [] },
];

describe('what waits on the phone', () => {
  it('is that of the person, of every kind, in the company that is open and in the others', () => {
    const work = sumUp(listed, 'u1', 'A');
    expect([count(work.here), count(work.all), work.elsewhere]).toEqual([{ documents: 3, crm: 1 }, { documents: 4, crm: 2 }, 2]);
    expect([totalOf(work.here), totalOf(work.all)]).toEqual([4, 6]);
    expect(work.byCompany).toEqual({ A: 3, B: 2 });
  });

  it('can be on the server already, when a send had no answer or the document waits only to be posted', () => {
    expect(sumUp(listed, 'u1', 'A').maybeThere).toBe(2);
    expect(sumUp(listed, 'u2', 'A').maybeThere).toBe(0);
  });

  it('all counts as here while no company is known', () => {
    const work = sumUp(listed, 'u1', null);
    expect([totalOf(work.here), work.elsewhere]).toEqual([6, 0]);
  });

  it('is counted also when one kind cannot be read, and then nobody says that all was sent', () => {
    const work = sumUp([{ kind: DOCUMENTS, rows: null }, listed[1]], 'u1', 'A');
    expect([count(work.here), work.isWhole]).toEqual([{ crm: 1 }, false]);
    expect(waitingText(work)).toBe('1 thing from the CRM not sent yet.');
    expect(waitingText(sumUp([{ kind: DOCUMENTS, rows: null }], 'u1', 'A'))).toBeNull();
    expect(waitingText(sumUp([{ kind: DOCUMENTS, rows: [] }], 'u1', 'A'))).toBe('Everything entered on this phone for this company has been sent.');
  });

  it('of another kind is counted beside the others, with the way to its page', () => {
    const work = sumUp([...listed.slice(0, 2), { kind: PAPERS, rows: [row('u1:A', 'A')] }], 'u1', 'A');
    expect(waitingText(work)).toBe('3 documents, 1 thing from the CRM and 1 paper for Ask AI not sent yet.');
    expect(work.here.map(({ page }) => page?.route)).toEqual([undefined, undefined, '/assistant']);
  });

  it('is said in words', () => {
    expect(countedText([])).toBe('');
    expect(countedText([{ ...DOCUMENTS, count: 1 }])).toBe('1 document');
    expect(countedText([{ ...DOCUMENTS, count: 2 }, { ...CRM, count: 3 }])).toBe('2 documents and 3 things from the CRM');
    expect([elsewhereText(0), elsewhereText(1), elsewhereText(2)]).toEqual([null, '1 more is waiting in another company. Switch to it to send it.', '2 more are waiting in another company. Switch to it to send them.']);
  });
});
