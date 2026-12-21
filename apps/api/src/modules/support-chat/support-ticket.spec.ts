import { agentSummary, contextOf, environmentOf, ticketRefOf, toTraceEntry, type ToolTraceEntry } from './support-ticket';

describe('ticket reference', () => {
  it('is SUP-<seq>', () => {
    expect(ticketRefOf(1042)).toBe('SUP-1042');
  });
});

describe('toTraceEntry', () => {
  it('keeps the tool, a truncated input, whether it worked, when it ran', () => {
    const entry = toTraceEntry('search_help', { query: 'stock quantity' }, 'Found 3 articles.', false, '2026-12-21T10:00:00.000Z');
    expect(entry.tool).toBe('search_help');
    expect(entry.input).toBe('{"query":"stock quantity"}');
    expect(entry.ok).toBe(false);
    expect(entry.result).toBe('Found 3 articles.');
    expect(entry.at).toBe('2026-12-21T10:00:00.000Z');
  });

  it('clips a long result, keeping the full data in the conversation instead', () => {
    const long = 'x'.repeat(1_000);
    expect(toTraceEntry('stock_level', {}, long, true).result.length).toBeLessThanOrEqual(400);
    expect(toTraceEntry('stock_level', { query: long }, 'ok', true).input.length).toBeLessThanOrEqual(200);
  });
});

describe('contextOf', () => {
  it('keeps a string fact and drops nothing else', () => {
    expect(contextOf('PO-1024, SKU RICE-001, Chennai Branch')).toBe('PO-1024, SKU RICE-001, Chennai Branch');
    expect(contextOf(null)).toBeNull();
    expect(contextOf(undefined)).toBeNull();
  });

  it('clips an overlong note', () => {
    expect(contextOf('x'.repeat(10_000))!.length).toBeLessThanOrEqual(600);
  });
});

describe('environmentOf', () => {
  it('puts the account facts in and appends the context under context', () => {
    expect(environmentOf({ plan: 'APPS', activeShops: 3 }, 'PO-1024')).toEqual({ plan: 'APPS', activeShops: 3, context: 'PO-1024' });
    expect(environmentOf({ plan: 'APPS' }, null)).toEqual({ plan: 'APPS' });
  });
});

describe('agentSummary', () => {
  it('uses the AI note, clipped', () => {
    expect(agentSummary('Good note', 'the reason')).toBe('Good note');
  });

  it('falls back to the reason, marked as unverified, when no note was written', () => {
    expect(agentSummary(null, 'Assistant unavailable: timeout')).toBe('No AI summary (the bot reported: Assistant unavailable: timeout)');
  });

  it('clips an overlong note', () => {
    expect(agentSummary('x'.repeat(2_000), 'r').length).toBeLessThanOrEqual(900);
  });
});

describe('trace entries in order', () => {
  it('records the calls as they happened', () => {
    const trace: ToolTraceEntry[] = [toTraceEntry('account_facts', {}, 'ok', true, '2026-12-21T10:00:01.000Z'), toTraceEntry('search_help', { query: 'stock' }, 'ok', true, '2026-12-21T10:00:02.000Z')];
    expect(trace.map((t) => t.tool)).toEqual(['account_facts', 'search_help']);
  });
});
