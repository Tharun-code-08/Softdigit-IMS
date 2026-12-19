import { activityText, tidyReason, type ActivitySummary } from './whatsapp-activity.format';

const empty: ActivitySummary = { days: 7, since: '2026-12-09T00:00:00.000Z', forms: [], drafts: [], failedDrafts: [], messages: [], failedMessages: [] };
const form = (over: Partial<ActivitySummary['forms'][number]> = {}) => ({ key: 'purchase_order', label: 'Purchase order', opened: 12, submitted: 10, expired: 1, cancelled: 1, stillOpen: 0, ...over });

describe('tidyReason', () => {
  it('is one short line, and says so when nothing was recorded', () => {
    expect(tidyReason('  Insufficient\n stock   for posting ')).toBe('Insufficient stock for posting');
    expect(tidyReason(null)).toBe('No reason recorded');
    expect(tidyReason('   ')).toBe('No reason recorded');
    const long = tidyReason('x '.repeat(100));
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('…')).toBe(true);
  });

  it('hides phone numbers and long ids and tokens that an error message may carry', () => {
    expect(tidyReason('Recipient +91 98000 01234 is not a valid WhatsApp number')).toBe('Recipient … is not a valid WhatsApp number');
    expect(tidyReason('Failed for 919800001234')).toBe('Failed for …');
    expect(tidyReason('Invalid token EAAGm0PX4ZCpsBAJZCqZBabcdefghijklmnop')).toBe('Invalid token …');
    expect(tidyReason('Stock 12 short by 3')).toBe('Stock 12 short by 3');
  });
});

describe('activityText', () => {
  it('says nothing happened when nothing did', () => {
    expect(activityText(empty)).toBe('📊 *WhatsApp activity, last 7 days*\n\nNothing happened on WhatsApp in this time.');
    expect(activityText({ ...empty, days: 1 })).toContain('last 1 day*');
  });

  it('lists forms with how many were submitted and how many were not finished, and leaves out forms never opened', () => {
    const text = activityText({ ...empty, forms: [form(), form({ key: 'invoice', label: 'Invoice', opened: 0, submitted: 0, expired: 0, cancelled: 0 }), form({ key: 'write_off', label: 'Write-off', opened: 2, submitted: 2, expired: 0, cancelled: 0 })] });
    expect(text).toContain('*Forms* (opened → submitted)');
    expect(text).toContain('• Purchase order: 12 → 10 (83%), 2 not finished');
    expect(text).toContain('• Write-off: 2 → 2 (100%)');
    expect(text).not.toContain('Invoice');
    expect(text).toContain('✅ Nothing failed.');
  });

  it('lists drafts as made, approved and failed, with how many still wait', () => {
    const text = activityText({ ...empty, drafts: [{ type: 'reading.po', label: 'Purchase order', made: 14, approved: 11, failed: 1, cancelled: 1, waiting: 1 }, { type: 'x', label: 'Never', made: 0, approved: 0, failed: 0, cancelled: 0, waiting: 0 }] });
    expect(text).toContain('*Drafts* (made / approved / failed)');
    expect(text).toContain('• Purchase order: 14 / 11 / 1, 1 waiting');
    expect(text).not.toContain('Never');
  });

  it('puts what failed under "Needs a look", with the reasons and how often, and no "nothing failed" line', () => {
    const text = activityText({
      ...empty,
      drafts: [{ type: 'a', label: 'Stock transfer', made: 3, approved: 1, failed: 2, cancelled: 0, waiting: 0 }],
      failedDrafts: [{ type: 'a', label: 'Stock transfer', reason: 'Insufficient stock for posting', count: 2 }, { type: 'b', label: 'Invoice', reason: 'Credit limit exceeded', count: 1 }],
      messages: [{ type: 'document', label: 'Documents (PDF)', sent: 18, failed: 2 }, { type: 'text', label: 'Text', sent: 90, failed: 0 }],
      failedMessages: [{ type: 'document', label: 'Documents (PDF)', error: 'Media upload failed', count: 2 }],
    });
    expect(text).toContain('*Needs a look*');
    expect(text).toContain('• Stock transfer failed 2 times: Insufficient stock for posting');
    expect(text).toContain('• Invoice failed once: Credit limit exceeded');
    expect(text).toContain('• 2 messages not delivered (documents (pdf)) of 20');
    expect(text).toContain('  Documents (PDF): Media upload failed (×2)');
    expect(text).not.toContain('Nothing failed');
    expect(text).not.toContain('Text:');
  });

  it('is short: at most five failed drafts and three message errors, however many there are', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ type: `t${i}`, label: `Kind ${i}`, reason: 'boom', count: 1 }));
    const text = activityText({ ...empty, drafts: [{ type: 't', label: 'x', made: 1, approved: 0, failed: 1, cancelled: 0, waiting: 0 }], failedDrafts: many, failedMessages: Array.from({ length: 6 }, (_, i) => ({ type: 'text', label: 'Text', error: `e${i}`, count: 1 })) });
    expect(text.match(/failed once/g)).toHaveLength(5);
    expect(text.match(/Text: e/g)).toHaveLength(3);
    expect(text.length).toBeLessThan(1500);
  });
});
