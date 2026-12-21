import { contextBlock, factOfToolCall, mergeFacts, type ThreadFact } from './support-thread-memory';

const at = '2026-12-23T10:00:00.000Z';

describe('factOfToolCall', () => {
  it('harvests the identity a diagnostic call named', () => {
    expect(factOfToolCall('lookup_order', { number: 'PO-1024' })).toEqual([{ key: 'order number', value: 'PO-1024' }]);
    expect(factOfToolCall('stock_level', { code: 'RICE-001', shop: 'Chennai Branch' })).toEqual([
      { key: 'SKU', value: 'RICE-001' },
      { key: 'shop', value: 'Chennai Branch' },
    ]);
    expect(factOfToolCall('lookup_user_permissions', { email: 'Sales@Example.com' })).toEqual([{ key: 'user', value: 'Sales@Example.com' }]);
  });

  it('only harvests lookups: searches and the hand-over establish nothing', () => {
    expect(factOfToolCall('search_help', { query: 'stock' })).toEqual([]);
    expect(factOfToolCall('account_facts', {})).toEqual([]);
    expect(factOfToolCall('escalate', { reason: 'unsure', context: 'PO-1024' })).toEqual([]);
    // A lookup without its key establishes nothing either.
    expect(factOfToolCall('lookup_invoice', {})).toEqual([]);
  });
});

describe('mergeFacts', () => {
  it('replaces the same key with the newest value and keeps the others', () => {
    const prior: ThreadFact[] = [
      { key: 'sku', value: 'OLD-1', at: 'earlier' },
      { key: 'shop', value: 'Delhi', at: 'earlier' },
    ];
    const merged = mergeFacts(prior, [{ key: 'SKU', value: 'RICE-001' }], at);
    expect(merged).toEqual([
      { key: 'shop', value: 'Delhi', at: 'earlier' },
      { key: 'sku', value: 'RICE-001', at },
    ]);
  });

  it('ignores junk and caps the list at twelve, newest kept', () => {
    const junk = [{ nonsense: true }, { key: 'x' }] as unknown[];
    const kept = mergeFacts(junk, [{ key: 'sku', value: 'A' }], at);
    expect(kept).toEqual([{ key: 'sku', value: 'A', at }]);
    const many = Array.from({ length: 20 }, (_, i) => ({ key: `k${i}`, value: 'v' }));
    expect(mergeFacts(null, many, at).length).toBe(12);
    expect(mergeFacts(null, many, at)[11]?.key).toBe('k19');
  });
});

describe('contextBlock', () => {
  it('lists the facts and the brief, and says nothing when empty', () => {
    const text = contextBlock({
      facts: [
        { key: 'order number', value: 'PO-1024', at },
        { key: 'shop', value: 'Chennai', at },
      ],
      brief: 'Customer reported a stuck PO.',
      escalations: 0,
    });
    expect(text).toContain('order number: PO-1024');
    expect(text).toContain('What happened earlier');
    expect(contextBlock({ facts: [], brief: null, escalations: 0 })).toBe('');
  });

  it('tells the bot when the same problem has been handed over before, harder the third time', () => {
    const once = contextBlock({ facts: [], brief: null, escalations: 1 });
    expect(once).toContain('once before');
    const thrice = contextBlock({ facts: [], brief: null, escalations: 3 });
    expect(thrice).toContain('3 times before');
    expect(thrice).toContain('Do not repeat');
  });
});
