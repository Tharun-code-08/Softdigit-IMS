import { FLOW_JSON_VERSION } from './add-product.flow';
import { checkFlowJson } from './flow-json-limits';
import { WRITE_OFF_FIELDS, WRITE_OFF_FLOW_JSON, WRITE_OFF_REASONS, WRITE_OFF_SCREEN } from './write-off.flow';

describe('the write-off flow', () => {
  const screen = WRITE_OFF_FLOW_JSON.screens[0]!;
  const children = screen.layout.children as Array<{ type: string; name?: string; required?: boolean; 'input-type'?: string; 'on-click-action'?: { payload: Record<string, string> } }>;

  it('keeps to Meta’s documented limits and is endpoint-free on the shared Flow JSON version', () => {
    expect(checkFlowJson(WRITE_OFF_FLOW_JSON)).toEqual([]);
    expect(WRITE_OFF_FLOW_JSON.version).toBe(FLOW_JSON_VERSION);
    expect(JSON.stringify(WRITE_OFF_FLOW_JSON)).not.toContain('data_exchange');
  });

  it('is one terminal screen that completes with every field, by the name the server reads', () => {
    expect(screen).toMatchObject({ id: WRITE_OFF_SCREEN, terminal: true, success: true });
    expect(Object.keys(children.find((c) => c.type === 'Footer')!['on-click-action']!.payload)).toEqual([...WRITE_OFF_FIELDS]);
  });

  it('warehouse and reason are dropdowns, the product is typed, the quantity a number; remarks are optional', () => {
    const by = Object.fromEntries(children.filter((c) => c.name).map((c) => [c.name!, c]));
    expect(by.warehouse).toMatchObject({ type: 'Dropdown', required: true });
    expect(by.reason).toMatchObject({ type: 'Dropdown', required: true });
    expect(by.product).toMatchObject({ type: 'TextInput', required: true });
    expect(by.quantity).toMatchObject({ type: 'TextInput', required: true, 'input-type': 'number' });
    expect(by.remarks).toMatchObject({ required: false });
  });

  it('offers a short list of reasons with distinct ids, and says approving takes the stock off', () => {
    expect(new Set(WRITE_OFF_REASONS.map((r) => r.id)).size).toBe(WRITE_OFF_REASONS.length);
    for (const r of WRITE_OFF_REASONS) expect(r.title.length).toBeLessThanOrEqual(30);
    expect((children.find((c) => c.type === 'TextBody') as unknown as { text: string }).text).toMatch(/takes the stock off right away/);
  });
});
