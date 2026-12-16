import { EDIT_PRODUCT_FIELDS, EDIT_PRODUCT_FLOW_JSON, EDIT_PRODUCT_SCREEN, STATUS_OPTIONS } from './edit-product.flow';
import { FLOW_JSON_VERSION } from './add-product.flow';
import { checkFlowJson } from './flow-json-limits';

describe('the Edit product flow', () => {
  const screen = EDIT_PRODUCT_FLOW_JSON.screens[0]!;
  const children = screen.layout.children as Array<{ type: string; name?: string; text?: string; 'input-type'?: string; required?: boolean; 'on-click-action'?: { name: string; payload: Record<string, string> } }>;

  it('keeps to Meta’s documented limits and declares everything it uses', () => {
    expect(checkFlowJson(EDIT_PRODUCT_FLOW_JSON)).toEqual([]);
  });

  it('is endpoint-free, like Add product, on the same Flow JSON version', () => {
    expect(EDIT_PRODUCT_FLOW_JSON.version).toBe(FLOW_JSON_VERSION);
    expect(EDIT_PRODUCT_FLOW_JSON).not.toHaveProperty('data_api_version');
    expect(JSON.stringify(EDIT_PRODUCT_FLOW_JSON)).not.toContain('data_exchange');
  });

  it('is one terminal screen that completes with every field, by the name the server reads', () => {
    expect(EDIT_PRODUCT_FLOW_JSON.screens).toHaveLength(1);
    expect(screen).toMatchObject({ id: EDIT_PRODUCT_SCREEN, terminal: true, success: true });
    const footer = children.find((c) => c.type === 'Footer')!;
    expect(footer['on-click-action']!.name).toBe('complete');
    expect(Object.keys(footer['on-click-action']!.payload)).toEqual([...EDIT_PRODUCT_FIELDS]);
  });

  it('the product is not a field of the form: it cannot be pointed at another product', () => {
    const names = children.filter((c) => c.name).map((c) => c.name);
    expect(names).toEqual(['name', 'category', 'brand', 'selling_price', 'purchase_price', 'gst_rate', 'hsn_code', 'status']);
    expect(JSON.stringify(EDIT_PRODUCT_FLOW_JSON)).not.toMatch(/product_id|productId|product_code/);
  });

  it('says which product it is, from the screen’s data', () => {
    expect(children[0]).toMatchObject({ type: 'TextHeading', text: '${data.heading}' });
  });

  it('does not offer to change the unit or the stock: those are not edited from here', () => {
    const names = children.filter((c) => c.name).map((c) => c.name);
    for (const left of ['unit', 'warehouse', 'storage_location', 'opening_stock']) expect(names).not.toContain(left);
  });

  it('offers exactly two states', () => {
    expect(STATUS_OPTIONS.map((o) => o.id)).toEqual(['active', 'inactive']);
  });
});
