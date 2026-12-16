import { FLOW_JSON_VERSION } from './add-product.flow';
import { checkFlowJson } from './flow-json-limits';
import { checkListDocAnswer, isListDocKind, LIST_DOC_FLOW_KEYS, LIST_DOCS, LIST_ITEMS_MAX_CHARS, listDocFields, listDocFlowJson, type ListDocKind } from './list-document';

describe.each(LIST_DOC_FLOW_KEYS)('the %s flow', (kind) => {
  const spec = LIST_DOCS[kind];
  const json = listDocFlowJson(kind);
  const screen = json.screens[0]!;
  const children = screen.layout.children as Array<{ type: string; name?: string; required?: boolean; 'max-length'?: string; 'helper-text'?: string; 'on-click-action'?: { name: string; payload: Record<string, string> } }>;

  it('keeps to Meta’s documented limits, endpoint-free, on the shared Flow JSON version', () => {
    expect(checkFlowJson(json)).toEqual([]);
    expect(json.version).toBe(FLOW_JSON_VERSION);
    expect(JSON.stringify(json)).not.toContain('data_exchange');
  });

  it('is one terminal screen that completes with exactly the fields it shows, by the name the server reads', () => {
    expect(screen).toMatchObject({ id: spec.screen, terminal: true, success: true });
    expect(Object.keys(children.find((c) => c.type === 'Footer')!['on-click-action']!.payload)).toEqual(listDocFields(spec));
    expect(children.filter((c) => c.name).map((c) => c.name)).toEqual(listDocFields(spec));
  });

  it('asks for who and where only when the kind has them, then the items (600 characters at most) and optional remarks', () => {
    const by = Object.fromEntries(children.filter((c) => c.name).map((c) => [c.name!, c]));
    expect(Boolean(by.customer)).toBe(spec.party === 'customer');
    expect(Boolean(by.supplier)).toBe(spec.party === 'supplier');
    expect(Boolean(by.warehouse)).toBe(spec.warehouse);
    expect(by.items).toMatchObject({ type: 'TextArea', required: true, 'max-length': String(LIST_ITEMS_MAX_CHARS) });
    expect(by.items!['helper-text']).toBe(spec.itemsHelper);
    expect(by.remarks).toMatchObject({ required: false });
    for (const dropdown of ['customer', 'supplier', 'warehouse']) if (by[dropdown]) expect(by[dropdown]).toMatchObject({ type: 'Dropdown', required: true });
  });

  it('declares the data keys the form service fills', () => {
    const keys = Object.keys(screen.data).sort();
    const expected = ['init_items', 'init_remarks', ...(spec.party ? ['parties', 'init_party'] : []), ...(spec.warehouse ? ['warehouses', 'init_warehouse'] : [])].sort();
    expect(keys).toEqual(expected);
  });
});

describe('the three kinds', () => {
  it('have distinct flows, screens, settings, and drafts', () => {
    const specs = LIST_DOC_FLOW_KEYS.map((k) => LIST_DOCS[k]);
    for (const field of ['flow', 'screen', 'settingKey'] as const) expect(new Set(specs.map((s) => s[field])).size).toBe(specs.length);
    expect(specs.map((s) => [s.flow, s.action, s.party, s.warehouse])).toEqual([
      ['stock_count', 'stocktake', null, true],
      ['customer_return', 'customer_return', 'customer', false],
      ['supplier_return', 'supplier_return', 'supplier', true],
    ]);
  });

  it('isListDocKind knows them, and not what is on the prototype', () => {
    expect(isListDocKind('stock_count')).toBe(true);
    expect(isListDocKind('constructor')).toBe(false);
    expect(isListDocKind('toString')).toBe(false);
  });
});

describe('checkListDocAnswer', () => {
  const check = (kind: ListDocKind, raw: Record<string, unknown>, offered: Parameters<typeof checkListDocAnswer>[2]) => checkListDocAnswer(LIST_DOCS[kind], raw, offered);

  it('a count: a warehouse the form offered and the lines; a count of 0 is a real count', () => {
    const out = check('stock_count', { warehouse: 'w1', items: 'Rice 5kg, 42\nSugar, 0', remarks: 'Monday count' }, { warehouses: ['w1'] });
    expect(out).toMatchObject({ ok: true, value: { partyId: null, warehouseId: 'w1', remarks: 'Monday count', truncated: false } });
    expect(out.ok && out.value.lines.map((l) => [l.name, l.quantity])).toEqual([['Rice 5kg', 42], ['Sugar', 0]]);
    expect(check('stock_count', { warehouse: 'wX', items: 'Rice, 1' }, { warehouses: ['w1'] })).toMatchObject({ ok: false, problems: ['Choose a warehouse from the list.'] });
  });

  it('a customer return: a customer the form offered, and no warehouse', () => {
    expect(check('customer_return', { customer: 'cu-1', warehouse: 'whatever', items: 'Rice, 3' }, { parties: ['cu-1'] })).toMatchObject({ ok: true, value: { partyId: 'cu-1', warehouseId: null } });
    expect(check('customer_return', { customer: 'cu-2', items: 'Rice, 3' }, { parties: ['cu-1'] })).toMatchObject({ ok: false, problems: ['Choose a customer from the list.'] });
  });

  it('a supplier return: both a supplier and a warehouse from what was offered, each said on its own', () => {
    const offer = { parties: ['su-1'], warehouses: ['w1'] };
    expect(check('supplier_return', { supplier: 'su-1', warehouse: 'w1', items: 'Rice, 3' }, offer)).toMatchObject({ ok: true, value: { partyId: 'su-1', warehouseId: 'w1' } });
    const out = check('supplier_return', { supplier: 'x', warehouse: 'y', items: 'Rice, 3', remarks: 'late' }, offer);
    expect(out.ok === false && out.problems).toEqual(['Choose a supplier from the list.', 'Choose a warehouse from the list.']);
    expect(out.ok === false && out.prefill).toMatchObject({ items: 'Rice, 3', remarks: 'late' });
  });

  it('needs an item (with the example for this kind), bounds remarks and the items it will read, and without an offer checks only the shape', () => {
    expect(check('customer_return', { customer: 'cu-1', items: ' ' }, null)).toMatchObject({ ok: false, problems: [expect.stringContaining('for example: Basmati rice 5kg, 3')] });
    expect(check('stock_count', { warehouse: 'w1', items: 'Rice, 1', remarks: 'r'.repeat(201) }, null)).toMatchObject({ ok: false, problems: [expect.stringContaining('Remarks are too long')] });
    const huge = check('stock_count', { warehouse: 'w1', items: 'Rice, 1\n'.repeat(2_000) }, null);
    expect(huge.ok === false && huge.prefill.items!.length).toBeLessThanOrEqual(5_000);
    expect(check('stock_count', { warehouse: 'w1', items: 'Rice, 1' }, null)).toMatchObject({ ok: true });
  });
});
