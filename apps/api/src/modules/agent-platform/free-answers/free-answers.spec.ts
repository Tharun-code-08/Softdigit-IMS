import { MOBILE_APP_CLIENT } from '@/common/auth/app-session';
import { RequestContextStore } from '@/common/context/request-context';
import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { DataShortcutsService, matchShortcut } from './data-shortcuts.service';
import { FreeAnswerService, type FreeAnswerInput } from './free-answer.service';
import { HOW_TOS, matchHowTo } from './howto';

const user = { id: 'u1', companyId: 'c1', permissions: ['product:read', 'report:view', 'purchase_order:read'] } as unknown as RequestUser;

describe('how-to answers', () => {
  it.each([
    ['How do I create a purchase order?', 'create-po'],
    ['how to make a PO', 'create-po'],
    ['po kaise banaye', 'create-po'],
    ['How do I receive stock from a supplier?', 'receive-stock'],
    ['how can i add a new product', 'create-product'],
    ['where do I see the sales report?', 'reports'],
    ['How to make an invoice', 'create-invoice'],
    ['how do i count stock', 'count-stock'],
    ['eway bill kaise banaye', 'eway-bill'],
    ['how to print barcode labels', 'print-label'],
  ])('answers %p', (question, id) => {
    expect(matchHowTo(question, user.permissions)?.id).toBe(id);
  });

  it.each([
    'create a purchase order', // a request: the assistant drafts it
    'how do I create a PO for Ravi with 5 boxes',
    'how much stock of pens',
    'how are sales this week',
    'how is my business doing',
    'where is my order',
  ])('leaves %p to the assistant', (question) => {
    expect(matchHowTo(question, user.permissions)).toBeNull();
  });

  it('says nothing about a page the person cannot open', () => {
    expect(matchHowTo('how to create a user', ['product:read'])).toBeNull();
  });

  it('answers in Hinglish when asked in Hinglish', () => {
    expect(matchHowTo('po kaise banaye', user.permissions)?.body).toContain('kholein');
    expect(matchHowTo('how to create po', user.permissions)?.body).toContain('Open');
  });

  it('gives each question to one answer only', () => {
    const keys = HOW_TOS.flatMap((h) => h.keys);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('tapped questions', () => {
  it.each([
    ['low_stock', 'low_stock'],
    ['📦 Low stock', 'low_stock'],
    ['Which products are low on stock?', 'low_stock'],
    ['📊 Snapshot', 'snapshot'],
    ['revenue', 'revenue_today'],
    ['How are sales this week?', 'sales_week'],
    ['Which invoices are unpaid?', 'unpaid'],
    ['overdue', 'overdue'],
  ])('%p is the %s shortcut', (text, key) => {
    expect(matchShortcut(text)).toBe(key);
  });

  it.each(['low stock of pens', 'what is low in Pune?', 'sales', 'constructor'])('%p is not a shortcut', (text) => {
    expect(matchShortcut(text)).toBeNull();
  });
});

function harness(overrides: { rows?: unknown[]; currency?: string; cache?: { contextHash: jest.Mock; lookup: jest.Mock } } = {}) {
  const registry = new ToolRegistry();
  const lowStock = jest.fn().mockResolvedValue(overrides.rows ?? [{ description: 'Blue pen', current_stock: '2', min_stock_level: '10' }]);
  const overview = jest.fn().mockResolvedValue({ salesCount: 3, salesValue: 125000, lowStockCount: 1, overdueInvoiceCount: 2 });
  for (const [name, handler] of [['low_stock', lowStock], ['sales_overview', overview]] as const) {
    registry.register({ name, description: name, inputSchema: {}, requiredPermission: 'report:view', featureFlag: name === 'low_stock' ? 'stock' : 'sales', handler });
  }
  const reports = {
    customerAging: jest.fn().mockResolvedValue({
      summary: { totalOutstanding: 5000, totalOverdue: 2000, overdueInvoiceCount: 1 },
      items: [{ customerName: 'Ravi Stores', totalOutstanding: 5000, overdueAmount: 2000 }],
      pagination: { totalCount: 1 },
    }),
  };
  const prisma = { tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ accountingCurrency: overrides.currency ?? 'INR', timeZone: 'Asia/Kolkata' }) } };
  const shortcuts = new DataShortcutsService(registry, reports as never, prisma as never);
  const settings = { forCompany: jest.fn().mockResolvedValue({ featureFlags: {} }) };
  const usageCommand = { detect: jest.fn((t: string) => t === 'usage'), replyFor: jest.fn().mockResolvedValue({ body: 'You have used 10%.', buttons: [] }) };
  const log = { record: jest.fn().mockResolvedValue(undefined) };
  const config = { get: jest.fn().mockReturnValue(undefined) };
  const service = new FreeAnswerService(shortcuts, settings as never, usageCommand as never, log as never, config as never, overrides.cache as never);
  const ask = (text: string, input: Partial<FreeAnswerInput> = {}) =>
    service.tryAnswer({ channel: 'WHATSAPP', companyId: 'c1', userId: 'u1', promptVersion: 'v1', text, loadUser: () => Promise.resolve(user), ...input });
  return { ask, log, config, lowStock, overview, reports, registry, settings };
}

describe('FreeAnswerService', () => {
  it('fills a tapped question from live data, and counts it without its text', async () => {
    const h = harness();
    const reply = await h.ask('low_stock');
    expect(reply?.body).toContain('Blue pen: 2 left (minimum 10)');
    expect(reply).toMatchObject({ live: true });
    expect(h.log.record).toHaveBeenCalledWith({ companyId: 'c1', userId: 'u1', channel: 'WHATSAPP', tier: 'shortcut', key: 'low_stock' });
  });

  it('gives no stored answer to a question about one record, and still answers the rest for free', async () => {
    const cache = { contextHash: jest.fn().mockReturnValue('hash'), lookup: jest.fn().mockResolvedValue({ id: 'a1', answer: 'Open the order: the page shows it.' }) };
    const h = harness({ cache });
    const question = 'what is still to receive';
    expect(await h.ask(question, { channel: 'ASSISTANT' })).toMatchObject({ cacheEntryId: 'a1' });
    expect(await h.ask(question, { channel: 'ASSISTANT', aboutRecord: true })).toBeNull();
    expect(cache.lookup).toHaveBeenCalledTimes(1);
    expect((await h.ask('low_stock', { channel: 'ASSISTANT', aboutRecord: true }))?.body).toContain('Blue pen');
  });

  it('caps a long list', async () => {
    const rows = Array.from({ length: 14 }, (_, i) => ({ description: `Item ${i}`, current_stock: 0, min_stock_level: 5 }));
    const reply = await harness({ rows }).ask('low_stock');
    expect(reply?.body).toContain('+4 more');
    expect(reply?.body).not.toContain('Item 10:');
  });

  it('keeps the snapshot format', async () => {
    const reply = await harness().ask('snapshot');
    expect(reply?.body.split('\n')).toEqual(['📊 Business Snapshot', 'Orders today: 3', 'Revenue today: ₹1,25,000', 'Low-stock items: 1', 'Overdue invoices: 2', 'Reply anytime to drill into details.']);
  });

  it('writes bold the panel’s way, with no buttons', async () => {
    const reply = await harness().ask('Which invoices are unpaid?', { channel: 'ASSISTANT' });
    expect(reply?.body).toContain('**₹5,000 unpaid**');
    expect(reply?.buttons).toBeUndefined();
  });

  it('leaves it to the AI when the person may not see the figures', async () => {
    const h = harness();
    const clerk = { ...user, permissions: [] } as unknown as RequestUser;
    for (const text of ['low_stock', 'snapshot', 'overdue']) {
      await expect(h.ask(text, { loadUser: () => Promise.resolve(clerk) })).resolves.toBeNull();
    }
    expect(h.lowStock).not.toHaveBeenCalled();
    expect(h.reports.customerAging).not.toHaveBeenCalled();
    expect(h.log.record).not.toHaveBeenCalled();
  });

  it('leaves it to the AI when the books are not in rupees, or the read fails', async () => {
    await expect(harness({ currency: 'AED' }).ask('low_stock')).resolves.toBeNull();
    const h = harness();
    h.lowStock.mockRejectedValue(new Error('db down'));
    await expect(h.ask('low_stock')).resolves.toBeNull();
  });

  it('answers "ok" as thanks, but not when it answers a question the assistant asked', async () => {
    const h = harness();
    await expect(h.ask('ok')).resolves.toEqual({ body: 'Anytime! 👍' });
    await expect(h.ask('ok', { lastReply: 'Shall I draft a purchase order for 20 boxes?' })).resolves.toBeNull();
    await expect(h.ask('ok', { lastReply: (await h.ask('hi'))!.body })).resolves.toEqual({ body: 'Anytime! 👍' });
  });

  it('answers greetings and usage in the panel without WhatsApp words', async () => {
    const h = harness();
    await expect(h.ask('hi', { channel: 'ASSISTANT' })).resolves.not.toHaveProperty('buttons');
    expect((await h.ask('help', { channel: 'ASSISTANT' }))?.body).not.toContain('notification settings');
    await expect(h.ask('usage', { channel: 'ASSISTANT' })).resolves.toEqual({ body: 'You have used 10%.' });
  });

  it('turns off with FREE_ANSWERS_ENABLED=false, keeping only the WhatsApp replies that came before', async () => {
    const h = harness();
    h.config.get.mockReturnValue('false');
    await expect(h.ask('low_stock')).resolves.toBeNull();
    await expect(h.ask('hi', { channel: 'ASSISTANT' })).resolves.toBeNull();
    await expect(h.ask('thanks')).resolves.toEqual({ body: 'Anytime! 👍' });
  });

  it('loads the user and settings to bind lookup to the channel and prompt mode', async () => {
    const cache = {
      contextHash: jest.fn().mockReturnValue('b'.repeat(64)),
      lookup: jest.fn().mockResolvedValue({ id: 'entry-1', answer: 'Open Settings and choose Document templates.', shared: false }),
    };
    const h = harness({ cache });
    await expect(h.ask('what does goods receipt mean', { channel: 'ASSISTANT', drafting: false })).resolves.toMatchObject({ cacheEntryId: 'entry-1' });
    expect(cache.contextHash).toHaveBeenCalledWith({
      channel: 'ASSISTANT',
      drafting: false,
      user,
      settings: { featureFlags: {} },
    });
    expect(cache.lookup).toHaveBeenCalledWith('c1', 'what does goods receipt mean', 'v1', 'b'.repeat(64));
  });
});

describe('FreeAnswerService in the phone app', () => {
  const onPhone = <T>(run: () => Promise<T>) => RequestContextStore.run({ requestId: 'r1', client: MOBILE_APP_CLIENT }, run);
  const asked = async (text: string, h = harness(), input: Partial<FreeAnswerInput> = { channel: 'ASSISTANT' }) => ({
    phone: (await onPhone(() => h.ask(text, input)))?.body,
    website: (await h.ask(text, input))?.body,
  });

  it('says where things are in its own words', async () => {
    const po = await asked('how to create po');
    expect(po.phone).toContain('tap the plus at the top');
    expect(po.website).toContain('**Buying → Purchase orders**');
    const help = await asked('help');
    expect([help.phone, help.website].map((text) => /spreadsheet/.test(text!))).toEqual([false, true]);
  });

  it('sends to the page that has the rest of a list', async () => {
    const rows = Array.from({ length: 14 }, (_, i) => ({ description: `Item ${i}`, current_stock: 0, min_stock_level: 5 }));
    const low = await asked('low_stock', harness({ rows }));
    expect(low.phone).toContain('+4 more under Low stock.');
    expect(low.website).toContain('+4 more in the Stock overview.');
  });

  it('leaves WhatsApp as it is', async () => {
    const { phone, website } = await asked('how to create po', harness(), {});
    expect(phone).toBe(website);
  });
});

describe('typed questions from live data', () => {
  function withTools(products: unknown[], shops = ['s1']) {
    const h = harness();
    const check = jest.fn().mockResolvedValue(products);
    const top = jest.fn().mockResolvedValue({ products: [{ description: 'Blue pen', total_issued_qty: '12' }] });
    const registry = h.registry;
    registry.register({ name: 'check_stock', description: 'c', inputSchema: {}, requiredPermission: 'product:read', featureFlag: 'stock', handler: check });
    registry.register({ name: 'top_selling', description: 't', inputSchema: {}, requiredPermission: 'report:view', featureFlag: 'sales', handler: top });
    const person = { ...user, role: 'SALES', shopId: shops[0], tenantShopIds: shops, accessibleShopIds: shops } as unknown as RequestUser;
    const ask = (text: string) => h.ask(text, { loadUser: () => Promise.resolve(person) });
    return { ...h, ask, check, top };
  }
  const pen = { description: 'Blue pen', uom: 'pcs', currentStock: 4, minStockLevel: 10 };

  it('gives the stock of exactly one matching product', async () => {
    const reply = await withTools([pen]).ask('stock of blue pen');
    expect(reply?.body).toContain('*Blue pen*: 4 pcs in stock.');
    expect(reply?.body).toContain('minimum of 10');
  });

  it.each([[[]], [[pen, { ...pen, description: 'Blue pen XL' }]]])('leaves no match or several to the assistant', async (rows) => {
    await expect(withTools(rows).ask('stock of blue pen')).resolves.toBeNull();
  });

  it('tries the singular when a plural finds nothing', async () => {
    const h = withTools([]);
    h.check.mockResolvedValueOnce([]).mockResolvedValueOnce([pen]);
    expect((await h.ask('stock of blue pens'))?.body).toContain('Blue pen');
    expect(h.check).toHaveBeenLastCalledWith(expect.anything(), { query: 'blue pen' });
  });

  it('ranks what sells best for somebody with one store, and leaves it to the assistant to name one of several', async () => {
    expect((await withTools([]).ask('top selling items this week'))?.body).toContain('1. Blue pen: 12');
    await expect(withTools([], ['s1', 's2']).ask('top selling items this week')).resolves.toBeNull();
  });

  it('asks for last month by its own dates', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-15T06:00:00Z'));
    try {
      const h = harness();
      await h.ask('sales last month');
      expect(h.overview).toHaveBeenCalledWith(expect.anything(), { date_from: '2026-12-01', date_to: '2026-12-31' });
    } finally {
      jest.useRealTimers();
    }
  });
});

