import type { ConfigService } from '@nestjs/config';
import { AddProductFormService } from './add-product-form.service';
import { EditProductFormService } from './edit-product-form.service';
import { flowsOpenTo } from './flow-access';
import { InvoiceFormService } from './invoice-form.service';
import { ListDocumentFormService } from './list-document-form.service';
import { PurchaseOrderFormService } from './purchase-order-form.service';
import { ReceiveGoodsFormService } from './receive-goods-form.service';
import { SalesOrderFormService } from './sales-order-form.service';
import { StockTransferFormService } from './stock-transfer-form.service';
import { WriteOffFormService } from './write-off-form.service';

const config = (values: Record<string, string | undefined>) => ({ get: (key: string) => values[key] }) as unknown as ConfigService;
const listed = (value?: string) => config({ WHATSAPP_FLOWS_COMPANY_IDS: value });

describe('flowsOpenTo', () => {
  it('offers forms to every workspace when no list is set', () => {
    expect(flowsOpenTo(listed(), 'c1')).toBe(true);
    expect(flowsOpenTo(listed(''), 'c1')).toBe(true);
  });

  it('offers forms only to the listed workspaces', () => {
    const cfg = listed(' c1 , c2,');
    expect(flowsOpenTo(cfg, 'c1')).toBe(true);
    expect(flowsOpenTo(cfg, 'c2')).toBe(true);
    expect(flowsOpenTo(cfg, 'c3')).toBe(false);
    // Not a part of an id.
    expect(flowsOpenTo(cfg, 'c')).toBe(false);
  });
});

describe('a workspace that is not listed', () => {
  // Every form's id is set, so only the list keeps the form back. `get` answers any WHATSAPP_FLOW_*_ID.
  const everyForm = {
    get: (key: string) => (key === 'WHATSAPP_FLOWS_COMPANY_IDS' ? 'c1' : /^WHATSAPP_FLOW_.+_ID$/.test(key) ? '1234567890' : undefined),
  } as unknown as ConfigService;
  // The other dependencies are empty objects: a form that is held back must not read or write anything.
  const build = <T>(Service: new (...args: never[]) => T): T => new Service(...([...Array(Service.length - 1).fill({}), everyForm] as never[]));
  const link = { id: 'l1', companyId: 'c2', userId: 'u1' } as never;
  const user = { id: 'u1', companyId: 'c2' } as never;

  it.each([
    ['add product', AddProductFormService],
    ['purchase order', PurchaseOrderFormService],
    ['sales order', SalesOrderFormService],
    ['invoice', InvoiceFormService],
    ['stock transfer', StockTransferFormService],
    ['write-off', WriteOffFormService],
  ] as const)('is not offered the %s form', async (_name, Service) => {
    const form = build(Service as never) as InvoiceFormService;
    expect(form.isAvailable('c2')).toBe(false);
    expect(form.isAvailable('c1')).toBe(true);
    await expect(form.open(link, user, 'conv1')).resolves.toBeNull();
  });

  it('is not offered the edit product or receive goods forms', async () => {
    const edit = build(EditProductFormService);
    const receive = build(ReceiveGoodsFormService);
    expect([edit.isAvailable('c2'), receive.isAvailable('c2')]).toEqual([false, false]);
    expect([edit.isAvailable('c1'), receive.isAvailable('c1')]).toEqual([true, true]);
    await expect(edit.open(link, user, 'conv1', 'p1')).resolves.toBeNull();
    await expect(receive.open(link, user, 'conv1', 'po1')).resolves.toBeNull();
  });

  it.each(['stock_count', 'customer_return', 'supplier_return'] as const)('is not offered the %s form', async (kind) => {
    const form = build(ListDocumentFormService);
    expect(form.isAvailable(kind, 'c2')).toBe(false);
    expect(form.isAvailable(kind, 'c1')).toBe(true);
    await expect(form.open(kind, link, user, 'conv1')).resolves.toBeNull();
  });
});
