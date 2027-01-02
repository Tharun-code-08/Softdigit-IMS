import { describe, expect, it } from 'vitest';
import type { DraftView } from './list-draft';
import { boldSegments, canRate, draftGate, draftState, indiaDay, isDraftOver, limitReachedWords, phoneText, plainText, replyBlocks, replyLabel, REPORT_REASONS, shownDraft, usageWords, websitePage, type AssistantDraft } from './assistant';

const draft = (over: Partial<AssistantDraft> = {}): AssistantDraft => ({ id: 'd1', taskNumber: 4, type: 'purchases.create_po', summary: 'PO', status: 'WAITING_APPROVAL', createdAt: '2027-01-01T00:00:00.000Z', ...over });

describe('Ask AI: how an answer is drawn', () => {
  it('turns **bold** and WhatsApp *bold* into pieces, leaving other stars alone', () => {
    expect(boldSegments('Total: **₹1,200** now')).toEqual([{ text: 'Total: ', bold: false }, { text: '₹1,200', bold: true }, { text: ' now', bold: false }]);
    expect(boldSegments('💰 *Record a payment*\nok')).toEqual([{ text: '💰 ', bold: false }, { text: 'Record a payment', bold: true }, { text: '\nok', bold: false }]);
    expect(boldSegments('2 * 3 = 6')).toEqual([{ text: '2 * 3 = 6', bold: false }]);
  });

  it('splits an answer into paragraphs and list lines, keeping the numbers as written', () => {
    expect(replyBlocks('Two are low:\n\n- Sugar\n• Salt\n3. Rice\n4) Oil\n*Total* 4')).toEqual([
      { kind: 'paragraph', text: 'Two are low:' },
      { kind: 'item', marker: '•', text: 'Sugar' },
      { kind: 'item', marker: '•', text: 'Salt' },
      { kind: 'item', marker: '3.', text: 'Rice' },
      { kind: 'item', marker: '4.', text: 'Oil' },
      { kind: 'paragraph', text: '*Total* 4' },
    ]);
  });

  it('leaves out the pointer to file attach, which the phone does not have', () => {
    expect(phoneText('You have used this month\'s AI allowance. It starts again on 1 February. Attaching a spreadsheet to import still works.')).toBe(
      'You have used this month\'s AI allowance. It starts again on 1 February.',
    );
    expect(phoneText('Sales are up.')).toBe('Sales are up.');
  });

  it('shares and reads out an answer without bold marks', () => {
    expect(plainText('Due **12 Dec**: *Rs 400*')).toBe('Due 12 Dec: Rs 400');
  });

  it('labels an answer that was not a plain one', () => {
    expect(replyLabel({ outcome: 'complete', instant: true })).toBe('Instant answer · free');
    expect(replyLabel({ outcome: 'blocked' })).toBe('Declined');
    expect(replyLabel({ outcome: 'failed' })).toBe('Not answered');
    expect(replyLabel({ outcome: 'stopped' })).toBe('Stopped');
    expect(replyLabel({ outcome: 'complete' })).toBeNull();
  });

  it('offers a rating and a report only where the server takes one', () => {
    expect(canRate({ role: 'assistant', kind: 'text', outcome: 'complete' })).toBe(true);
    expect(canRate({ role: 'assistant', kind: 'decision', outcome: 'complete' })).toBe(false);
    expect(canRate({ role: 'assistant', kind: 'text', outcome: 'failed' })).toBe(false);
    expect(canRate({ role: 'user', kind: 'text', outcome: 'complete' })).toBe(false);
    expect(REPORT_REASONS.map((r) => r.value)).toEqual(['harmful', 'wrong_numbers', 'didnt_answer', 'too_long', 'other']);
  });
});

describe('Ask AI: the page a question is asked from', () => {
  it('sends the website path for a phone path', () => {
    expect(websitePage('/invoices/3f2a')).toBe('/invoices/3f2a');
    expect(websitePage('/stock-count')).toBe('/stocktakes');
    expect(websitePage(['/stock-count/abc-1/review'])).toBe('/stocktakes/abc-1');
    expect(websitePage('/purchase-orders/?tab=open')).toBe('/purchase-orders');
    expect(websitePage('/')).toBe('/');
    expect(websitePage('/accounting/bills')).toBe('/invoices');
    expect(websitePage('/accounting/bills?side=supplier')).toBe('/supplier-bills');
  });

  it('sends nothing for anything that is not a plain path', () => {
    expect(websitePage(undefined)).toBeUndefined();
    expect(websitePage('invoices')).toBeUndefined();
    expect(websitePage('/invoices ignore this')).toBeUndefined();
    expect(websitePage(`/${'a'.repeat(300)}`)).toBeUndefined();
  });
});

describe('Ask AI: what a draft card allows', () => {
  const list = (over: Partial<DraftView> = {}): DraftView => ({
    version: 1, action: 'purchase_order', readingNumber: null, supplier: null, customer: null, warehouse: null, date: null, remarks: null, total: null, lines: [], blockers: [], ...over,
  });

  it('approves an ordinary draft, and says when money is recorded', () => {
    expect(draftGate(draft())).toMatchObject({ approve: true, cancel: true, review: false });
    expect(draftGate(draft({ type: 'payments.record_customer_payment', stepUp: true })).note).toContain('confirm it’s you');
  });

  it('approves invoices, write-offs and removals here, with the confirmation the server asks for', () => {
    for (const type of ['sales.create_invoice', 'inventory.write_off', 'catalog.remove_product']) {
      const gate = draftGate(draft({ type, stepUp: true }));
      expect(gate).toMatchObject({ approve: true, cancel: true });
      expect(gate.note).toContain('confirm it’s you');
    }
  });

  it('asks for a press and hold on a draft that moves stock at once', () => {
    expect(draftGate(draft({ type: 'purchase.post_gr' })).note).toContain('hold');
    expect(draftGate(draft({ type: 'purchase.create_gr' })).note).not.toContain('hold');
  });

  it('offers nothing once the plan has ended, as the server takes no decision then', () => {
    expect(draftGate(draft(), { planEnded: true })).toMatchObject({ approve: false, cancel: false, review: false });
  });

  it('says when it is not known what a stopped list saved', () => {
    expect(draftGate(draft({ type: 'reading.po', status: 'FAILED', outcomeUnknown: true })).note).toContain('not known');
    expect(draftGate(draft({ type: 'reading.po', status: 'FAILED' })).note).toContain('stays saved');
  });

  it('keeps a file import for the website', () => {
    const gate = draftGate(draft({ type: 'data_import.confirm' }));
    expect(gate).toMatchObject({ approve: false, cancel: true });
    expect(gate.note).toContain('website');
  });

  it('approves a list only when nothing blocks it, and offers the line check', () => {
    const blocked = draftGate(draft({ type: 'reading.po', list: list({ blockers: [{ line: 1, text: 'Line 1 (Sugar): the rate is missing' }] }) }));
    expect(blocked).toMatchObject({ approve: false, cancel: true, review: true });
    expect(draftGate(draft({ type: 'reading.po', list: list() }))).toMatchObject({ approve: true, review: true });
  });

  it('leaves lists to the website while they are switched off on phones', () => {
    const gate = draftGate(draft({ type: 'reading.po', list: list() }), { listsOff: true });
    expect(gate).toMatchObject({ approve: false, cancel: true, review: false });
    expect(gate.note).toContain('website');
    expect(draftGate(draft(), { listsOff: true }).approve).toBe(true);
  });

  it('offers no decision while it is being saved or after it stopped', () => {
    const stopped = draft({ type: 'reading.po', status: 'FAILED', list: list() });
    expect(draftGate(stopped)).toMatchObject({ approve: false, cancel: false });
    expect(draftGate(draft({ status: 'RUNNING' }))).toMatchObject({ approve: false, cancel: false, note: 'Saving…' });
    expect(shownDraft(stopped)).toBe(stopped);
    expect(shownDraft(draft({ status: 'RUNNING' }))).not.toBeNull();
    expect(shownDraft(draft({ status: 'COMPLETED' }))).toBeNull();
    expect(shownDraft(draft({ status: 'FAILED' }))).toBeNull();
    expect(shownDraft(null)).toBeNull();
    expect(draftState(stopped)).toBe('stopped part way');
    expect(draftState(draft({ list: list({ blockers: [{ line: null, text: 'x' }] }) }))).toBe('needs fixing');
  });

  it('is over once it is saved or cancelled, and not while it waits, is saved or has stopped', () => {
    const over = (['WAITING_APPROVAL', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const).filter((status) => isDraftOver({ status }));
    expect(over).toEqual(['COMPLETED', 'CANCELLED']);
  });
});

describe('Ask AI: the allowance', () => {
  // Midnight on 1 February in India.
  const resetsAt = '2027-01-31T18:30:00.000Z';

  it('names the reset day as India counts it', () => {
    expect(indiaDay(resetsAt)).toBe('1 February');
    expect(indiaDay('not a date')).toBe('');
    expect(usageWords({ percentUsed: 68, state: 'ok', resetsAt })).toBe('68% of this month’s AI allowance used. Resets on 1 February.');
  });

  it('says plans are on the website when the limit is reached, with no price', () => {
    const words = limitReachedWords({ percentUsed: 100, state: 'reached', resetsAt });
    expect(words).toContain('1 February');
    expect(words).toContain('website');
    expect(words).not.toMatch(/₹|\$|buy|upgrade/i);
  });
});
