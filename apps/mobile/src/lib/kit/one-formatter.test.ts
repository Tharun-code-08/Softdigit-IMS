import { describe, expect, it } from 'vitest';
import { appFiles, countBy, grown } from './source-files';
import { momentsAsDays, ownFormats } from './source-rules';

/**
 * Amounts are written by lib/kit/rupees and lib/format, days and moments by lib/kit/dates, lib/kit/clock and lib/format, and nobody
 * else asks the phone how it would write them. The numbers are those of today and may only become less, as in read-aloud.test.ts.
 */
const FORMATTERS = ['src/lib/format.ts', 'src/lib/kit/clock.ts', 'src/lib/kit/rupees.ts'];
const OWN: Record<string, number> = {
  'components/WhatsAppSend': 1,
  'lib/hr/notice-text': 1,
  'lib/service-notices': 1,
  'lib/support-chat': 1,
};
/** A field that is named like a moment and goes to `formatDate`. */
const AS_DAYS: Record<string, number> = {
  // `requiredAt` is the day by which goods are needed. The server keeps it with the time 00:00.
  'app/approvals': 1,
  // `savedAt` is a number, and `formatDate` takes a number for a moment.
  'lib/queue-words': 1,
};

const files = appFiles();

describe('one way to write a date and an amount', () => {
  it('is looked for, or the numbers would say nothing', () => {
    expect(ownFormats(`when.toLocaleString('en-IN') new Intl.NumberFormat() // Intl.DateTimeFormat`)).toBe(2);
    expect(momentsAsDays('formatDate(order.createdAt) formatDate(one.validUpto) formatDate(bill.billDate) instantText(postedAt)')).toBe(2);
  });

  it('stands in three files', () => expect(grown(countBy(files.filter((file) => !FORMATTERS.includes(file)), ownFormats), OWN)).toEqual([]));
  it('a moment is no day', () => expect(grown(countBy(files, momentsAsDays), AS_DAYS)).toEqual([]));
});
