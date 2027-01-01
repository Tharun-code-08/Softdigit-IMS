import { describe, expect, it } from 'vitest';
import { booksState, usesBillAgeing, type BooksInput } from './books-state';

const ask = (over: Partial<BooksInput> = {}) => booksState({ module: { usable: true }, canReport: true, status: { loading: false, error: null }, ...over });
const refused = (status: number, code?: string, message?: string) => ({ response: { status, data: { success: false, error: { code, message } } } });

describe('why an accounting report can or cannot be shown', () => {
  it('says the books are not set up, and never shows figures then', () => {
    for (const books of ['NOT_SET_UP', 'SETTING_UP']) expect(ask({ status: { books, loading: false, error: null } }).kind).toBe('not-started');
    expect(ask({ status: { books: 'ACTIVE', loading: false, error: null } })).toEqual({ kind: 'ready' });
  });

  it('keeps plan, setting and role apart', () => {
    expect(ask({ module: { usable: false, blockedBy: 'plan' } }).kind).toBe('not-in-plan');
    expect(ask({ module: { usable: false, blockedBy: 'config' } }).kind).toBe('switched-off');
    expect(ask({ module: { usable: false, blockedBy: 'role' } }).kind).toBe('no-permission');
    expect(ask({ canReport: false }).kind).toBe('no-permission');
    expect(ask({ status: { loading: false, error: refused(403, 'PLAN_FEATURE_REQUIRED') } }).kind).toBe('not-in-plan');
  });

  it('never takes a failed request for a reason', () => {
    const offline = { isAxiosError: true, message: 'Network Error' };
    expect(ask({ status: { loading: false, error: offline } }).kind).toBe('failed');
    expect(ask({ status: { loading: false, error: refused(500) } }).kind).toBe('failed');
    expect(ask({ status: { loading: true, error: null } }).kind).toBe('loading');
    // What was answered before still holds while asking again fails.
    expect(ask({ status: { books: 'ACTIVE', loading: false, error: offline } }).kind).toBe('ready');
  });

  it('lets the report answer for itself when only the status is refused', () => {
    expect(ask({ status: { loading: false, error: refused(403, 'FORBIDDEN') } }).kind).toBe('ready');
    // Not asked at all (no permission to read the status): the same.
    expect(ask().kind).toBe('ready');
  });

  it('gives customers’ unpaid bills where the books cannot answer', () => {
    expect(usesBillAgeing(ask({ module: { usable: false, blockedBy: 'plan' } }), true)).toBe(true);
    expect(usesBillAgeing(ask({ status: { books: 'NOT_SET_UP', loading: false, error: null } }), true)).toBe(true);
    expect(usesBillAgeing(ask({ module: { usable: false, blockedBy: 'plan' } }), false)).toBe(false);
    expect(usesBillAgeing(ask(), true)).toBe(false);
    expect(usesBillAgeing(ask({ status: { loading: false, error: refused(500) } }), true)).toBe(false);
  });
});
