import { beforeEach, describe, expect, it, vi } from 'vitest';

const warning = vi.fn();
vi.mock('sonner', () => ({ toast: { warning: (...args: unknown[]) => warning(...args) } }));

import { readWarnings, showResponseWarnings } from './request-warnings';

const header = (messages: unknown) => encodeURIComponent(JSON.stringify(messages));

describe('request warnings (X-Warnings)', () => {
  beforeEach(() => warning.mockClear());

  it('reads the URI-encoded JSON list of messages, keeping only text', () => {
    expect(readWarnings(header(['Over budget: 5202 Office Rent at Main Shop', 'Second ₹ warning']))).toEqual(['Over budget: 5202 Office Rent at Main Shop', 'Second ₹ warning']);
    expect(readWarnings(header(['ok', 3, '', null]))).toEqual(['ok']);
  });

  it('treats a missing or unreadable header as no warnings', () => {
    expect(readWarnings(undefined)).toEqual([]);
    expect(readWarnings('')).toEqual([]);
    expect(readWarnings('%E0%A4%A')).toEqual([]);
    expect(readWarnings(header({ not: 'a list' }))).toEqual([]);
  });

  it('shows each warning of a response as a toast', () => {
    showResponseWarnings({ 'x-warnings': header(['One', 'Two']) });
    expect(warning.mock.calls.map((c) => c[0])).toEqual(['One', 'Two']);
    showResponseWarnings({});
    showResponseWarnings(undefined);
    expect(warning).toHaveBeenCalledTimes(2);
  });
});
