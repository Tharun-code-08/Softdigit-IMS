import { FLOW_JSON_VERSION } from './add-product.flow';
import { checkFlowJson } from './flow-json-limits';
import { STOCK_TRANSFER_FIELDS, STOCK_TRANSFER_FLOW_JSON, STOCK_TRANSFER_SCREEN, TRANSFER_ITEMS_MAX_CHARS } from './stock-transfer.flow';

describe('the stock transfer flow', () => {
  const screen = STOCK_TRANSFER_FLOW_JSON.screens[0]!;
  const children = screen.layout.children as Array<{ type: string; name?: string; required?: boolean; 'max-length'?: string; 'helper-text'?: string; 'data-source'?: string; 'on-click-action'?: { name: string; payload: Record<string, string> } }>;

  it('keeps to Meta’s documented limits and is endpoint-free on the shared Flow JSON version', () => {
    expect(checkFlowJson(STOCK_TRANSFER_FLOW_JSON)).toEqual([]);
    expect(STOCK_TRANSFER_FLOW_JSON.version).toBe(FLOW_JSON_VERSION);
    expect(JSON.stringify(STOCK_TRANSFER_FLOW_JSON)).not.toContain('data_exchange');
  });

  it('is one terminal screen that completes with every field, by the name the server reads', () => {
    expect(screen).toMatchObject({ id: STOCK_TRANSFER_SCREEN, terminal: true, success: true });
    const footer = children.find((c) => c.type === 'Footer')!;
    expect(Object.keys(footer['on-click-action']!.payload)).toEqual([...STOCK_TRANSFER_FIELDS]);
  });

  it('two warehouse dropdowns over the same list, and the items as a text area that teaches the shape', () => {
    const by = Object.fromEntries(children.filter((c) => c.name).map((c) => [c.name!, c]));
    expect(by.from_warehouse).toMatchObject({ type: 'Dropdown', required: true });
    expect(by.to_warehouse).toMatchObject({ type: 'Dropdown', required: true });
    expect(by.from_warehouse!['data-source']).toBe(by.to_warehouse!['data-source']);
    expect(by.items).toMatchObject({ type: 'TextArea', required: true, 'max-length': String(TRANSFER_ITEMS_MAX_CHARS) });
    expect(by.items!['helper-text']).toMatch(/name, quantity/);
    expect(by.notes).toMatchObject({ required: false });
  });

  it('says the stock moves only when posted', () => {
    expect((children.find((c) => c.type === 'TextBody') as unknown as { text: string }).text).toMatch(/only when you post/i);
  });
});
