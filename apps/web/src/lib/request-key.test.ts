import { describe, expect, it } from 'vitest';
import { requestKeyFor } from './request-key';

describe('requestKeyFor', () => {
  it('keeps the key while the payload is unchanged, so a retry replays the first request', () => {
    const first = requestKeyFor(null, { shopId: 's1', items: [{ productId: 'p1', quantity: 2 }] });
    const retry = requestKeyFor(first, { shopId: 's1', items: [{ productId: 'p1', quantity: 2 }] });

    expect(retry.key).toBe(first.key);
  });

  it('issues a new key once the payload changes', () => {
    const first = requestKeyFor(null, { shopId: 's1', items: [{ productId: 'p1', quantity: 2 }] });
    const edited = requestKeyFor(first, { shopId: 's1', items: [{ productId: 'p1', quantity: 3 }] });

    expect(edited.key).not.toBe(first.key);
    expect(edited.key.length).toBeGreaterThan(8);
  });
});
