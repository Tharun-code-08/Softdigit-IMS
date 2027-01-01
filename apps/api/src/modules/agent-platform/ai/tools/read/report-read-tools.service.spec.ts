import { ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry } from '../tool-registry';
import { MODEL_RESULT_BUDGET } from './fit-for-model';
import { ReportReadToolsService } from './report-read-tools.service';

const NEW_TOOLS = [
  'customer_dues',
  'supplier_payables',
  'returns_report',
  'gst_summary',
  'stock_movements',
  'goods_receipts',
  'goods_issues',
  'product_margins',
  'dead_stock',
];

const person = (permissions: string[]) => ({ id: 'u1', companyId: 'c1', permissions }) as unknown as RequestUser;

function setup() {
  const registry = new ToolRegistry();
  const reports = {
    customerAging: jest.fn().mockResolvedValue({ summary: { totalOutstanding: 1200 }, rows: [{ customerName: 'Asha' }] }),
    outstanding: jest.fn().mockResolvedValue([{ supplier_name: 'Acme', outstanding: 500n }]),
    returnsReport: jest.fn().mockResolvedValue([]),
    stockLedger: jest.fn().mockResolvedValue({ rows: [] }),
    grRegister: jest.fn().mockResolvedValue([]),
    giRegister: jest.fn().mockResolvedValue([]),
    productProfitability: jest.fn().mockResolvedValue({ rows: [] }),
    deadStock: jest.fn().mockResolvedValue({ rows: [] }),
  };
  const gst = { summary: jest.fn().mockResolvedValue({ net: { tax: 90 } }) };
  const subscriptions = { assertFeature: jest.fn().mockResolvedValue(undefined) };
  new ReportReadToolsService(registry, reports as never, gst as never, subscriptions as never).onModuleInit();
  const run = (name: string, input: Record<string, unknown> = {}, user = person(['report:view'])) =>
    registry.get(name)!.handler({ user }, input);
  return { registry, reports, gst, subscriptions, run };
}

describe('report read tools: who sees them', () => {
  it('offers all nine to a person who may view reports, and none to one who may not', () => {
    const { registry } = setup();
    const allowed = registry.listFor(person(['report:view']), {}).map((t) => t.name);
    for (const name of NEW_TOOLS) expect(allowed).toContain(name);
    const denied = registry.listFor(person(['product:read']), {}).map((t) => t.name);
    for (const name of NEW_TOOLS) expect(denied).not.toContain(name);
  });

  it('hides a tool when the company switched its area off', () => {
    const { registry } = setup();
    const names = registry.listFor(person(['report:view']), { sales: false, stock: false, purchase: false }).map((t) => t.name);
    for (const name of ['customer_dues', 'gst_summary', 'product_margins', 'stock_movements', 'goods_issues', 'dead_stock', 'supplier_payables', 'goods_receipts']) {
      expect(names).not.toContain(name);
    }
  });

  it('every tool needs the same permission as its report page', () => {
    const { registry } = setup();
    for (const name of NEW_TOOLS) expect(registry.get(name)!.requiredPermission).toBe('report:view');
  });
});

describe('report read tools: each reads the report the app already has, as the person asking', () => {
  it('customer_dues passes the user and sorts by overdue amount', async () => {
    const { run, reports } = setup();
    const user = person(['report:view']);
    const out = (await run('customer_dues', { customer_name: ' Asha ', overdue_only: true, shop_id: 's1' }, user)) as Record<string, unknown>;
    expect(reports.customerAging).toHaveBeenCalledWith(user, expect.objectContaining({ customer_name: 'Asha', show_overdue_only: true, shop_id: 's1', sort_by: 'overdueAmount' }));
    expect(out.summary).toEqual({ totalOutstanding: 1200 });
  });

  it('gst_summary hands the dates to the GST service, which validates them', async () => {
    const { run, gst } = setup();
    await run('gst_summary', { from: '2026-11-01', to: '2026-11-30' });
    expect(gst.summary).toHaveBeenCalledWith(expect.anything(), '2026-11-01', '2026-11-30', undefined);
  });

  it('a missing GST date is passed on empty, so the report refuses it instead of the tool guessing a period', async () => {
    const { run, gst } = setup();
    await run('gst_summary', { from: '2026-11-01' });
    expect(gst.summary).toHaveBeenCalledWith(expect.anything(), '2026-11-01', '', undefined);
  });

  it('stock_movements, goods_receipts and goods_issues pass product, dates and warehouse through', async () => {
    const { run, reports } = setup();
    await run('stock_movements', { product_id: 'p1', date_from: '2026-12-01', shop_id: 's1' });
    expect(reports.stockLedger).toHaveBeenCalledWith(expect.anything(), 'p1', '2026-12-01', undefined, 's1', { page: 1, limit: 40 }, true);
    await run('goods_receipts', { gr_number: 'GR-1', status: 'POSTED' });
    expect(reports.grRegister).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ gr_number: 'GR-1', status: 'POSTED' }), { page: 1, limit: 40 });
    await run('goods_issues', { reason: 'DAMAGE' });
    expect(reports.giRegister).toHaveBeenCalledWith(expect.anything(), undefined, undefined, undefined, { page: 1, limit: 40, reason: 'DAMAGE' });
  });

  it('stock_movements of a product without a store asks for every store, not for that of the request alone', async () => {
    const { run, reports } = setup();
    await run('stock_movements', { product_id: 'p1' });
    const [, product, , , shopId, , allShops] = reports.stockLedger.mock.calls[0]!;
    expect({ product, shopId, allShops }).toEqual({ product: 'p1', shopId: undefined, allShops: true });
  });

  it('dead_stock keeps the number of days sensible', async () => {
    const { run, reports } = setup();
    await run('dead_stock', {});
    expect(reports.deadStock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ days_unsold: 90 }));
    await run('dead_stock', { days_unsold: -5 });
    expect(reports.deadStock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ days_unsold: 1 }));
    await run('dead_stock', { days_unsold: 999999 });
    expect(reports.deadStock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ days_unsold: 3650 }));
  });

  it('product_margins sorts by profit unless asked otherwise', async () => {
    const { run, reports } = setup();
    await run('product_margins', { loss_only: true });
    expect(reports.productProfitability).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ sort_by: 'profit', show_loss_only: true }));
    await run('product_margins', { sort_by: 'margin' });
    expect(reports.productProfitability).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ sort_by: 'margin' }));
  });
});

describe('report read tools: the Plus-only reports keep their plan check', () => {
  it('supplier_payables and returns_report check enterprise reports before reading', async () => {
    const { run, reports, subscriptions } = setup();
    await run('supplier_payables', { shop_id: 's1' });
    expect(subscriptions.assertFeature).toHaveBeenCalledWith('c1', 'enterprise_reports');
    expect(reports.outstanding).toHaveBeenCalledWith(expect.anything(), 'supplier', 's1', 1, 100);
    await run('returns_report', { kind: 'purchase' });
    expect(reports.returnsReport).toHaveBeenCalledWith(expect.anything(), 'purchase', expect.anything());
  });

  it('on a plan without it, nothing is read and the refusal reaches the model', async () => {
    const { run, reports, subscriptions } = setup();
    subscriptions.assertFeature.mockRejectedValue(new ForbiddenException('This feature requires Plus.'));
    await expect(run('supplier_payables')).rejects.toThrow('requires Plus');
    await expect(run('returns_report', { kind: 'sales' })).rejects.toThrow('requires Plus');
    expect(reports.outstanding).not.toHaveBeenCalled();
    expect(reports.returnsReport).not.toHaveBeenCalled();
  });

  it('the other tools do not ask for the Plus plan', async () => {
    const { run, subscriptions } = setup();
    await run('customer_dues');
    await run('gst_summary', { from: '2026-11-01', to: '2026-11-30' });
    await run('stock_movements');
    expect(subscriptions.assertFeature).not.toHaveBeenCalled();
  });

  it('turns a bigint from a raw query into a plain number', async () => {
    const { run } = setup();
    const out = (await run('supplier_payables')) as { rows: { outstanding: number }[] };
    expect(out.rows[0]!.outstanding).toBe(500);
  });
});

describe('report read tools: a long report is cut on a row boundary and says so', () => {
  it('keeps the total and the summary whole, shows whole rows, and counts what it left out', async () => {
    const { run, reports } = setup();
    const rows = Array.from({ length: 300 }, (_, i) => ({ customerName: `Customer number ${i}`, outstanding: 1000 + i, overdue: i }));
    reports.customerAging.mockResolvedValue({ summary: { totalOutstanding: 999999, customers: 300 }, rows });
    const out = (await run('customer_dues')) as { summary: unknown; rows: unknown[]; rowsTotal: number; note: string };
    expect(out.summary).toEqual({ totalOutstanding: 999999, customers: 300 });
    expect(out.rowsTotal).toBe(300);
    expect(out.rows.length).toBeLessThan(300);
    expect(out.note).toContain('Do not present this as the whole list');
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(MODEL_RESULT_BUDGET);
    // Every shown row is complete.
    for (const row of out.rows) expect(row).toEqual(expect.objectContaining({ customerName: expect.any(String), overdue: expect.any(Number) }));
  });
});
