import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { aboutDocument, documentFacts, documentName, DOCUMENT_TEXT, endStatus, fileNameOf, inOrder, leftText } from './document-text';
import type { EmployeeDocument } from './document-types';

const paper = (id: string, patch: Partial<EmployeeDocument> = {}): EmployeeDocument =>
  ({ id, version: 1, kind: 'CERTIFICATE', title: null, endsOn: null, type: 'PNG', size: 86_016, addedBy: 'Meena', addedAt: '2026-03-02T06:00:00.000Z', deleted: null, ...patch });
// 20:30 in London is the next day in India.
const gone = paper('d4', { kind: 'BANK_PROOF', deleted: { by: 'Suganya', at: '2026-03-05T20:30:00.000Z', reason: 'It belonged to somebody else' } });

describe('a document', () => {
  it('warns 30 days before it ends, and says when it is over', () => {
    const on = (endsOn: string | null, patch: Partial<EmployeeDocument> = {}) => endStatus(paper('x', { endsOn, ...patch }), '2026-12-24');
    expect([on('2026-12-23'), on('2026-12-24'), on('2027-01-23'), on('2027-01-24'), on(null), on('2026-01-01', { deleted: gone.deleted })]).toEqual(['expired', 'ends-soon', 'ends-soon', null, null, null]);
  });

  it('says what it is, or who deleted it and why, by the clocks of the company', () => {
    expect([documentName(paper('x')), documentName(paper('x', { title: 'Retail training' }))]).toEqual(['Certificate', 'Retail training']);
    expect(aboutDocument(paper('x', { title: 'Retail training', endsOn: '2027-06-30' }))).toBe('Certificate · Ends on Wed 30 Jun 2027');
    expect(aboutDocument(paper('x'))).toBe('');
    expect(aboutDocument(gone)).toBe('Deleted by Suganya on Fri 6 Mar 2026: It belonged to somebody else');
    expect(documentFacts(paper('x'))).toEqual([{ label: 'End date', value: 'None' }, { label: 'File', value: 'PNG, 84 KB' }, { label: 'Added', value: 'Mon 2 Mar 2026, Meena' }]);
    expect(documentFacts(gone).map(({ label }) => label)).toEqual(['File', 'Added']);
  });

  it('is handed on under its kind alone', () => {
    expect([fileNameOf(paper('x', { title: 'PAN ABCDE1234F', kind: 'CONTRACT', type: 'PDF' })), fileNameOf(paper('x', { type: 'JPEG' }))]).toEqual(['Contract.pdf', 'Certificate.jpg']);
  });

  it('comes oldest first for somebody who has left, and the deleted ones stay last', () => {
    const all = [paper('d3'), paper('d2'), paper('d1'), gone];
    expect([inOrder(all, false), inOrder(all, true)].map((list) => list.map(({ id }) => id))).toEqual([['d3', 'd2', 'd1', 'd4'], ['d1', 'd2', 'd3', 'd4']]);
  });
});

it('the page and its windows have the words of the website', () => {
  const website = ['DocumentDialogs.tsx', 'DocumentsTab.tsx'].map((file) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/documents', file), 'utf8')).join('\n');
  expect(Object.values(DOCUMENT_TEXT).filter((words) => !website.includes(words))).toEqual([]);
  expect(website).toContain(leftText('{name}'));
});
