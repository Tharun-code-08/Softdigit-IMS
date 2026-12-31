import { describe, expect, it } from 'vitest';
import { boldSegments, canRate, draftGate, indiaDay, limitReachedWords, phoneText, plainText, replyBlocks, replyLabel, REPORT_REASONS, shownDraft, usageWords, websitePage, type AssistantDraft } from './assistant';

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
  });

  it('sends nothing for anything that is not a plain path', () => {
    expect(websitePage(undefined)).toBeUndefined();
    expect(websitePage('invoices')).toBeUndefined();
    expect(websitePage('/invoices ignore this')).toBeUndefined();
    expect(websitePage(`/${'a'.repeat(300)}`)).toBeUndefined();
  });
});

describe('Ask AI: what a draft card allows', () => {
  it('approves an ordinary draft, and says when money is recorded', () => {
    expect(draftGate(draft())).toMatchObject({ approve: true, cancel: true });
    expect(draftGate(draft({ type: 'payments.record_customer_payment', stepUp: true })).note).toContain('confirm it’s you');
  });

  it('keeps invoices, write-offs, removals, lists and file imports for the website', () => {
    for (const type of ['sales.create_invoice', 'inventory.write_off', 'catalog.remove_product', 'data_import.confirm', 'reading.po']) {
      const gate = draftGate(draft({ type }));
      expect(gate).toMatchObject({ approve: false, cancel: true });
      expect(gate.note).toContain('website');
    }
    expect(draftGate(draft({ list: { lines: [] } })).approve).toBe(false);
  });

  it('keeps a change that switches a product off for the website too, and no other product change', () => {
    const change = (...lines: string[]) => draft({ type: 'catalog.update_product', summary: ['✏️ *Product update draft*', 'Product: LED Panel 20W (ELEC0501)', ...lines].join('\n') });
    for (const off of [change('- Deactivate the product'), change('- Sell price: ₹450 → ₹899', '- Deactivate the product')]) {
      const gate = draftGate(off);
      expect(gate).toMatchObject({ approve: false, cancel: true });
      expect(gate.note).toContain('website');
    }
    expect(draftGate(change('- Activate the product')).approve).toBe(true);
    expect(draftGate(change('- description: "Old" → "Deactivate the product"')).approve).toBe(true);
  });

  it('offers no button on a list that stopped part way', () => {
    const stopped = draft({ type: 'reading.po', status: 'FAILED', list: {} });
    expect(draftGate(stopped)).toMatchObject({ approve: false, cancel: false });
    expect(shownDraft(stopped)).toBe(stopped);
    expect(shownDraft(draft({ status: 'COMPLETED' }))).toBeNull();
    expect(shownDraft(draft({ status: 'FAILED' }))).toBeNull();
    expect(shownDraft(null)).toBeNull();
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
