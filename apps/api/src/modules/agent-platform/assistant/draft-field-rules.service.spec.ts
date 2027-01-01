import { MODULE_KEYS } from '@/common/config/module-registry';
import type { CustomFieldSnapshot } from '@/common/config/custom-fields';
import { withRecordFields } from '../reading/record-fields';
import { DraftFieldRulesService, missingFieldsReply, type MissingField } from './draft-field-rules.service';

const user = { id: 'u1', companyId: 'c1', shopId: 's1', role: 'OWNER' } as never;

const field = (fieldKey: string, over: Partial<CustomFieldSnapshot> = {}): CustomFieldSnapshot => ({
  fieldKey, label: fieldKey.toUpperCase(), fieldType: 'text', required: false, searchable: false, readRoles: [], writeRoles: [], sortOrder: 0, ...over,
});

function rules(custom: Record<string, CustomFieldSnapshot[]> = {}, settings: Record<string, { mandatoryFields?: string[]; hiddenFields?: string[] }> = {}) {
  const modules = Object.fromEntries(MODULE_KEYS.map((key) => [key, { enabled: true, config: { mandatoryFields: [], hiddenFields: [], ...settings[key] } }]));
  const resolver = { resolve: jest.fn().mockResolvedValue({ modules, customFields: custom }) };
  return { service: new DraftFieldRulesService(resolver as never), resolver };
}

describe('the company’s field rules for a draft approved in the phone app', () => {
  it('does nothing for a draft that creates no record, or a company without rules', async () => {
    const none = rules();
    expect(await none.service.check(user, { type: 'sales.confirm_so', payload: { salesOrderId: 'so' } })).toEqual({});
    expect(none.resolver.resolve).not.toHaveBeenCalled();
    expect(await none.service.check(user, { type: 'partner.create_supplier', payload: { supplierName: 'Acme' } })).toEqual({});
    expect(none.resolver.resolve).toHaveBeenCalledWith({ shopId: 's1' });
  });

  it('names a required field, and takes its value with the other defaults', async () => {
    const h = rules({ suppliers: [field('zone', { required: true }), field('rating', { defaultValue: 'new' })] });
    const task = { type: 'partner.create_supplier', payload: { supplierName: 'Acme' } };
    expect(await h.service.check(user, task)).toEqual({ missing: [{ module: 'suppliers', record: 'Suppliers', records: 1, key: 'zone', label: 'ZONE', type: 'text' }] });
    expect(await h.service.check(user, task, { suppliers: { zone: 'north', other: 'x' }, customers: 'x' })).toEqual({
      payload: { supplierName: 'Acme', customFields: { zone: 'north', rating: 'new' } },
    });
    expect(task.payload).toEqual({ supplierName: 'Acme' });
  });

  it('asks for a mandatory standard field, checks what is sent, and drops a hidden one', async () => {
    const h = rules({}, { invoices: { mandatoryFields: ['dueDate'], hiddenFields: ['remarks'] } });
    const task = { type: 'sales.create_invoice', payload: { customerId: 'c', remarks: 'cash' } };
    const asked = { module: 'invoices', record: 'Invoices', records: 1, key: 'dueDate', label: 'Due date', type: 'date' };
    expect(await h.service.check(user, task)).toEqual({ missing: [asked] });
    expect(await h.service.check(user, task, { invoices: { dueDate: 'soon' } })).toEqual({ missing: [{ ...asked, message: 'Not a valid value' }] });
    expect(await h.service.check(user, task, { invoices: { dueDate: '2027-02-01' } })).toEqual({ payload: { customerId: 'c', dueDate: '2027-02-01' } });
  });

  it('covers the records a list draft creates on the side, and holds their values on the draft', async () => {
    const h = rules(
      { suppliers: [field('zone', { required: true })], products: [field('shelf', { required: true })] },
      { 'purchase-orders': { mandatoryFields: ['remarks', 'lineCategory'] }, products: { mandatoryFields: ['brand'] } },
    );
    const draft = {
      reading: true, version: 1, action: 'purchase_order', supplier: { id: null, name: 'Acme', create: true },
      lines: [{ index: 1, isNew: true }, { index: 2, isNew: true }, { index: 3, isNew: false, productId: 'p' }],
    };
    const task = { type: 'reading.po', payload: draft };
    const first = (await h.service.check(user, task)) as { missing: Array<{ module: string; key: string; records: number }> };
    expect(first.missing.map((m) => [m.module, m.key, m.records])).toEqual([['suppliers', 'zone', 1], ['products', 'brand', 2], ['products', 'shelf', 2]]);
    const filled = await h.service.check(user, task, { suppliers: { zone: 'north' }, products: { shelf: 'A1', brand: 'Acme' } });
    expect(filled).toEqual({
      payload: {
        ...draft,
        recordFields: {
          suppliers: { values: {}, customFields: { zone: 'north' }, hidden: [] },
          products: { values: { brand: 'Acme' }, customFields: { shelf: 'A1' }, hidden: [] },
        },
      },
    });
  });

  it('asks for a new product’s HSN code line by line, and puts no one value on them all', async () => {
    const h = rules({}, { products: { mandatoryFields: ['hsnCode'] } });
    const draft = { reading: true, version: 1, action: 'add_products', lines: [{ index: 1, isNew: true, name: 'Tea' }, { index: 3, isNew: true, name: 'Sugar' }] };
    const task = { type: 'reading.products', payload: draft };
    const asked = { module: 'products', record: 'Products', records: 1, key: 'hsnCode', label: 'HSN code', type: 'text' };
    const tea = { ...asked, line: 1, lineName: 'Tea' };
    const sugar = { ...asked, line: 3, lineName: 'Sugar' };
    expect(await h.service.check(user, task)).toEqual({ missing: [tea, sugar] });
    expect(await h.service.check(user, task, { products: { hsnCode: '0902' } })).toEqual({ missing: [tea, sugar] });
    expect(await h.service.check(user, task, { products: { hsnCode: { 1: '0902', 3: 'sugar' } } })).toEqual({ missing: [{ ...sugar, message: 'Not a valid value' }] });
    expect(await h.service.check(user, task, { products: { hsnCode: { 1: '0902', 3: '1701' } } })).toEqual({
      payload: { ...draft, recordFields: { products: { values: {}, lines: { 1: { hsnCode: '0902' }, 3: { hsnCode: '1701' } }, hidden: [] } } },
    });
    expect(missingFieldsReply(4, [tea, sugar] as MissingField[])).toBe('Task #4 is still waiting: your company requires HSN code (Products: Tea, Sugar).');
  });

  it('adds what is held to a create’s body, and hides what the company hides', () => {
    const held = { 'purchase-orders': { values: { contractId: 'k', lineCategory: 'Goods' }, customFields: { note: 'x' }, hidden: ['remarks'] } };
    expect(withRecordFields(held, 'purchase-orders', { remarks: 'terms', items: [{ lineCategory: 'Service' }, {}] })).toEqual({
      contractId: 'k', customFields: { note: 'x' }, items: [{ lineCategory: 'Service' }, { lineCategory: 'Goods' }],
    });
    const body = { supplierName: 'Acme' };
    expect(withRecordFields(held, 'suppliers', body)).toBe(body);
    expect(withRecordFields(undefined, 'suppliers', body)).toBe(body);
  });
});
