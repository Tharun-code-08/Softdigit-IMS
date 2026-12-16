import { FLOW_JSON_VERSION } from './add-product.flow';
import { checkFlowJson } from './flow-json-limits';
import { ITEMS_MAX_CHARS, OTHER_SUPPLIER, PURCHASE_ORDER_FIELDS, PURCHASE_ORDER_FLOW_JSON, PURCHASE_ORDER_SCREEN } from './purchase-order.flow';

describe('the purchase order flow', () => {
  const screen = PURCHASE_ORDER_FLOW_JSON.screens[0]!;
  const children = screen.layout.children as Array<{ type: string; name?: string; label?: string; required?: boolean; 'max-length'?: string; 'helper-text'?: string; 'on-click-action'?: { name: string; payload: Record<string, string> } }>;

  it('keeps to Meta’s documented limits and declares everything it uses', () => {
    expect(checkFlowJson(PURCHASE_ORDER_FLOW_JSON)).toEqual([]);
  });

  it('is endpoint-free on the same Flow JSON version as the other forms', () => {
    expect(PURCHASE_ORDER_FLOW_JSON.version).toBe(FLOW_JSON_VERSION);
    expect(PURCHASE_ORDER_FLOW_JSON).not.toHaveProperty('data_api_version');
    expect(JSON.stringify(PURCHASE_ORDER_FLOW_JSON)).not.toContain('data_exchange');
  });

  it('is one terminal screen that completes with every field, by the name the server reads', () => {
    expect(PURCHASE_ORDER_FLOW_JSON.screens).toHaveLength(1);
    expect(screen).toMatchObject({ id: PURCHASE_ORDER_SCREEN, terminal: true, success: true });
    const footer = children.find((c) => c.type === 'Footer')!;
    expect(footer['on-click-action']!.name).toBe('complete');
    expect(Object.keys(footer['on-click-action']!.payload)).toEqual([...PURCHASE_ORDER_FIELDS]);
  });

  it('header fields are dropdowns, the items are a text area that teaches the shape and asks for no more than 600 characters', () => {
    const by = Object.fromEntries(children.filter((c) => c.name).map((c) => [c.name!, c]));
    expect(by.supplier).toMatchObject({ type: 'Dropdown', required: true });
    expect(by.warehouse).toMatchObject({ type: 'Dropdown', required: true });
    expect(by.items).toMatchObject({ type: 'TextArea', required: true, 'max-length': String(ITEMS_MAX_CHARS) });
    expect(by.items!['helper-text']).toMatch(/name, quantity, rate/);
    expect(by.supplier_name).toMatchObject({ type: 'TextInput', required: false });
    expect(by.remarks).toMatchObject({ type: 'TextInput', required: false });
    expect(ITEMS_MAX_CHARS).toBeLessThanOrEqual(600);
  });

  it('offers a way to type a supplier that is not in the list, whose id cannot be a real supplier id', () => {
    expect(OTHER_SUPPLIER.id).toBe('__other__');
    expect(OTHER_SUPPLIER.title.length).toBeLessThanOrEqual(30);
  });

  it('has no price, date or total field: the draft takes them from the products and the day', () => {
    const names = children.filter((c) => c.name).map((c) => c.name);
    expect(names).toEqual(['supplier', 'supplier_name', 'warehouse', 'items', 'remarks']);
  });
});

describe('checkFlowJson covers a TextArea', () => {
  it('a label over 20 characters and a repeated field name are found', () => {
    const flow = JSON.parse(JSON.stringify(PURCHASE_ORDER_FLOW_JSON));
    const items = flow.screens[0].layout.children.find((c: { name?: string }) => c.name === 'items');
    items.label = 'A label that is far too long';
    flow.screens[0].layout.children.push({ type: 'TextArea', label: 'Again', name: 'items' });
    const found = checkFlowJson(flow).map((v) => v.message).join(' | ');
    expect(found).toMatch(/label "A label that is far too long" is 28 characters; at most 20/);
    expect(found).toContain('field name "items" is used twice');
  });
});
