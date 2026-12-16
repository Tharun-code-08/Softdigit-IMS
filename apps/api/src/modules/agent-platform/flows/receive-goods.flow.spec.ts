import { FLOW_JSON_VERSION } from './add-product.flow';
import { checkFlowJson } from './flow-json-limits';
import { RECEIVE_GOODS_FIELDS, RECEIVE_GOODS_FLOW_JSON, RECEIVE_GOODS_SCREEN } from './receive-goods.flow';

describe('the receive goods flow', () => {
  const screen = RECEIVE_GOODS_FLOW_JSON.screens[0]!;
  const children = screen.layout.children as Array<{ type: string; name?: string; text?: string; required?: unknown; visible?: unknown; 'max-length'?: string; 'on-click-action'?: { name: string; payload: Record<string, string> } }>;

  it('keeps to Meta’s documented limits and declares everything it uses', () => {
    expect(checkFlowJson(RECEIVE_GOODS_FLOW_JSON)).toEqual([]);
  });

  it('is endpoint-free on the same Flow JSON version as the other forms', () => {
    expect(RECEIVE_GOODS_FLOW_JSON.version).toBe(FLOW_JSON_VERSION);
    expect(RECEIVE_GOODS_FLOW_JSON).not.toHaveProperty('data_api_version');
    expect(JSON.stringify(RECEIVE_GOODS_FLOW_JSON)).not.toContain('data_exchange');
  });

  it('is one terminal screen that completes with every field, by the name the server reads', () => {
    expect(screen).toMatchObject({ id: RECEIVE_GOODS_SCREEN, terminal: true, success: true });
    const footer = children.find((c) => c.type === 'Footer')!;
    expect(footer['on-click-action']!.name).toBe('complete');
    expect(Object.keys(footer['on-click-action']!.payload)).toEqual([...RECEIVE_GOODS_FIELDS]);
  });

  it('the order is not a field: it lives in the session, so the form cannot be pointed at another order', () => {
    expect(children.filter((c) => c.name).map((c) => c.name)).toEqual(['storage_location', 'items', 'supplier_ref', 'remarks']);
    expect(JSON.stringify(RECEIVE_GOODS_FLOW_JSON)).not.toMatch(/po_id|poId|purchase_order_id/);
  });

  it('says which order it is, and what to do, from the screen’s data', () => {
    expect(children[0]).toMatchObject({ type: 'TextHeading', text: '${data.heading}' });
    expect(children[1]).toMatchObject({ type: 'TextBody', text: '${data.note}' });
  });

  it('the storage location is shown and required only when there is a choice; the items box is required and asks for no more than 600 characters', () => {
    const storage = children.find((c) => c.name === 'storage_location')!;
    expect(storage).toMatchObject({ type: 'Dropdown', required: '${data.storage_required}', visible: '${data.storage_visible}' });
    expect(children.find((c) => c.name === 'items')).toMatchObject({ type: 'TextArea', required: true, 'max-length': '600' });
  });

  it('has no date, price or serial field: the draft takes the receipt date from the day and the prices from the order', () => {
    const names = children.filter((c) => c.name).map((c) => c.name);
    for (const left of ['date', 'rate', 'price', 'serial', 'supplier']) expect(names).not.toContain(left);
  });
});
