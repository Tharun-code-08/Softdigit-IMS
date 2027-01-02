import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-router', () => ({ router: { push: vi.fn() } }));
vi.mock('@/api/client', () => ({ api: {} }));
vi.mock('@/hooks/use-mobile-config', () => ({ useMobileConfig: () => ({ data: undefined }) }));

import { unwrapData, extractApiError } from './envelope';
import { parseQuantity } from './quantity';
import { dayText, formatCurrency, formatDate, formatMoney, humanizeCode, instantText } from './format';
import { setCompanyZone } from './kit/clock';
import { hasPermission } from './permissions';
import { isValidDateString } from './local-date';
import type { AuthUser } from '@/store/authStore';
import { invoiceBalance } from '@/hooks/use-invoices';

const user = (over: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u1',
  email: 'u@example.test',
  name: 'User',
  role: 'SHOP_USER',
  shopId: 's1',
  permissions: ['product:read'],
  ...over,
});

describe('unwrapData', () => {
  it('returns the data field of an API envelope', () => {
    expect(unwrapData({ success: true, data: [1, 2] })).toEqual([1, 2]);
  });
  it('returns a bare payload unchanged', () => {
    expect(unwrapData({ id: 'x' })).toEqual({ id: 'x' });
    expect(unwrapData(null)).toBeNull();
  });
  it('unwraps one level only, so list responses keep their paging fields', () => {
    expect(unwrapData({ data: { data: [1], total: 1 } })).toEqual({ data: [1], total: 1 });
  });
});

describe('extractApiError', () => {
  it('prefers the structured error message', () => {
    expect(extractApiError({ response: { data: { error: { message: 'Nope' }, message: 'other' } } })).toBe('Nope');
  });
  it('is undefined when the server sent no message', () => {
    expect(extractApiError({ message: 'Network Error' })).toBeUndefined();
  });
});

describe('parseQuantity', () => {
  it('accepts plain, padded and comma-decimal input', () => {
    expect(parseQuantity('2')).toBe(2);
    expect(parseQuantity(' 1.5 ')).toBe(1.5);
    expect(parseQuantity('1,5')).toBe(1.5);
  });
  it('is NaN for empty or non-numeric text, so callers can reject it', () => {
    expect(parseQuantity('')).toBeNaN();
    expect(parseQuantity('abc')).toBeNaN();
  });
});

describe('formatCurrency', () => {
  it('uses Indian digit grouping with two decimals', () => {
    expect(formatCurrency(1234567)).toBe('₹12,34,567.00');
    expect(formatCurrency('865')).toBe('₹865.00');
  });
  it('falls back to zero for missing or invalid values', () => {
    expect(formatCurrency(null)).toBe('₹0.00');
    expect(formatCurrency('not a number')).toBe('₹0.00');
  });
  it('has the minus before the sign of the rupee, as everywhere', () => {
    expect(formatCurrency('-4295')).toBe('-₹4,295.00');
    // Rounded away: there is nothing below 0 to show.
    expect(formatCurrency(-0.001)).toBe('₹0.00');
  });
});

describe('formatMoney', () => {
  it('uses the rupee format for INR or a missing currency', () => {
    expect(formatMoney(865, 'INR')).toBe('₹865.00');
    expect(formatMoney(865)).toBe('₹865.00');
  });
  it('prefixes other currencies with their code', () => {
    expect(formatMoney(1234.5, 'usd')).toBe('USD 1,234.50');
    expect(formatMoney('bad', 'EUR')).toBe('EUR 0.00');
  });
});

describe('the day on a document', () => {
  it('is the same whatever the clock of the phone says', () => {
    expect(['2027-01-02', '2027-01-02T00:00:00.000Z', '2026-09-05T00:00:00.000Z', '1999-12-31'].map(formatDate)).toEqual(['2 Jan 2027', '2 Jan 2027', '5 Sep 2026', '31 Dec 1999']);
  });
  it('is a dash when there is none, and what is no date stays as it is', () => {
    expect([formatDate(null), formatDate(undefined), formatDate('')]).toEqual(['—', '—', '—']);
    expect([formatDate('soon'), formatDate('2026-02-30'), formatDate('12 Nov 2026')]).toEqual(['soon', '2026-02-30', '12 Nov 2026']);
  });
  it('is what a page gets from formatDate', () => expect(formatDate).toBe(dayText));
});

describe('a moment', () => {
  it('is written as the day that it was in the company', () => {
    // Half past five in the morning of the 2nd in India, and still the 1st in London.
    expect(instantText('2027-01-01T23:59:00.000Z')).toBe('2 Jan 2027');
    expect(instantText('2027-01-01T18:29:59.000Z')).toBe('1 Jan 2027');
    setCompanyZone('Europe/London');
    expect(instantText('2027-01-01T23:59:00.000Z')).toBe('1 Jan 2027');
    setCompanyZone(null);
  });
  it('can be a number, which no day is', () => {
    const saved = Date.parse('2027-01-01T20:00:00.000Z');
    expect([instantText(saved), formatDate(saved)]).toEqual(['2 Jan 2027', '2 Jan 2027']);
  });
  it('is a dash when there is none, and what is no moment stays as it is', () => {
    expect([instantText(null), instantText(undefined), instantText(''), instantText('soon')]).toEqual(['—', '—', '—', 'soon']);
  });
});

describe('local dates', () => {
  it('accepts only real YYYY-MM-DD dates', () => {
    expect(isValidDateString('2027-06-30')).toBe(true);
    expect(isValidDateString(' 2028-02-29 ')).toBe(true);
    expect(isValidDateString('2026-02-30')).toBe(false);
    expect(isValidDateString('2026-13-01')).toBe(false);
    expect(isValidDateString('30/06/2027')).toBe(false);
    expect(isValidDateString('')).toBe(false);
  });
});

describe('invoiceBalance', () => {
  it('is the total less payments and credits', () => {
    expect(invoiceBalance({ totalValue: 900, paidValue: 300, creditedValue: 100 })).toBe(500);
    expect(invoiceBalance({ totalValue: 900, paidValue: 0 })).toBe(900);
  });
  it('never goes negative when an invoice is overpaid', () => {
    expect(invoiceBalance({ totalValue: 900, paidValue: 1000 })).toBe(0);
  });
});

describe('hasPermission', () => {
  it('denies when signed out', () => {
    expect(hasPermission(null, 'product:read')).toBe(false);
  });
  it('checks the permission list for ordinary roles', () => {
    expect(hasPermission(user(), 'product:read')).toBe(true);
    expect(hasPermission(user(), 'goods_issue:create')).toBe(false);
  });
  it('grants everything to owners and admins', () => {
    expect(hasPermission(user({ role: 'OWNER', permissions: [] }), 'anything')).toBe(true);
    expect(hasPermission(user({ role: 'ADMIN', permissions: [] }), 'anything')).toBe(true);
  });
});

describe('rn-zlib-shim', () => {
  it('emits zlib-compatible deflate data through the stream-like API that bwip-js uses', async () => {
    const mod = (await import('./rn-zlib-shim.js')) as unknown as { default: ZlibShim } & ZlibShim;
    const shim = mod.default ?? mod;
    const input = Buffer.from('label '.repeat(500));
    const chunks: Buffer[] = [];
    let ended = false;
    const deflator = shim.createDeflate({ level: shim.Z_DEFAULT_COMPRESSION, strategy: shim.Z_DEFAULT_STRATEGY });
    deflator.on('data', (chunk) => chunks.push(chunk as Buffer));
    deflator.on('end', () => {
      ended = true;
    });
    deflator.end(input);
    expect(ended).toBe(true);
    expect(zlib.inflateSync(Buffer.concat(chunks)).equals(input)).toBe(true);
  });
});

type ZlibShim = {
  Z_DEFAULT_COMPRESSION: number;
  Z_DEFAULT_STRATEGY: number;
  createDeflate(options: object): {
    on(event: string, handler: (value?: unknown) => void): unknown;
    end(data: Uint8Array): void;
  };
};

describe('humanizeCode', () => {
  it('turns API codes into sentence-case text', () => {
    expect(humanizeCode('PURCHASE_ORDER')).toBe('Purchase order');
    expect(humanizeCode('OUTSIDE')).toBe('Outside');
    expect(humanizeCode('')).toBe('');
    expect(humanizeCode(null)).toBe('');
  });
});
