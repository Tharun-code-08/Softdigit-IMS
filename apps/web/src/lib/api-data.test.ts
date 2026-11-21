import { describe, expect, it } from 'vitest';
import { apiData } from './api-data';

const envelope = (data?: unknown) => ({ data: { success: true, ...(data === undefined ? {} : { data }), meta: { requestId: 'r' } } });

describe('apiData', () => {
  it('reads the result out of the envelope', () => {
    expect(apiData(envelope({ id: 1 }))).toEqual({ id: 1 });
    expect(apiData(envelope([1, 2]))).toEqual([1, 2]);
  });

  it('reads a null result as null, not as the envelope around it', () => {
    expect(apiData(envelope(null))).toBeNull();
  });

  it('keeps falsy results that are not null', () => {
    expect(apiData(envelope(0))).toBe(0);
    expect(apiData(envelope(false))).toBe(false);
    expect(apiData(envelope(''))).toBe('');
  });

  it('returns a body that is not an envelope as it is', () => {
    expect(apiData({ data: [{ id: 1 }] })).toEqual([{ id: 1 }]);
    expect(apiData({ data: 'plain text' })).toBe('plain text');
    expect(apiData({ data: { rows: [], total: 0 } })).toEqual({ rows: [], total: 0 });
    // An unwrapped body with its own `data` field reads as before.
    expect(apiData({ data: { data: { id: 2 }, meta: {} } })).toEqual({ id: 2 });
  });

  it('returns an envelope with no data (a handler that returned nothing) as it is', () => {
    expect(apiData(envelope())).toEqual({ success: true, meta: { requestId: 'r' } });
  });

  it('copes with no response at all', () => {
    expect(apiData(undefined)).toBeUndefined();
    expect(apiData(null)).toBeUndefined();
    expect(apiData({})).toBeUndefined();
  });
});
