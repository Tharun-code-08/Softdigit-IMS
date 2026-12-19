import { FLOW_JSON_VERSION } from './add-product.flow';
import { checkFlowJson } from './flow-json-limits';
import { INVOICE_FIELDS, INVOICE_FLOW_JSON, INVOICE_SCREEN } from './invoice.flow';

describe('the invoice flow', () => {
  const screen = INVOICE_FLOW_JSON.screens[0]!;
  const children = screen.layout.children as Array<{ type: string; name?: string; required?: boolean; 'input-type'?: string; 'on-click-action'?: { name: string; payload: Record<string, string> } }>;

  it('keeps to Meta’s documented limits and declares everything it uses', () => {
    expect(checkFlowJson(INVOICE_FLOW_JSON)).toEqual([]);
  });

  it('is endpoint-free on the same Flow JSON version as the other forms', () => {
    expect(INVOICE_FLOW_JSON.version).toBe(FLOW_JSON_VERSION);
    expect(INVOICE_FLOW_JSON).not.toHaveProperty('data_api_version');
    expect(JSON.stringify(INVOICE_FLOW_JSON)).not.toContain('data_exchange');
  });

  it('is one terminal screen that completes with every field, by the name the server reads', () => {
    expect(INVOICE_FLOW_JSON.screens).toHaveLength(1);
    expect(screen).toMatchObject({ id: INVOICE_SCREEN, terminal: true, success: true });
    const footer = children.find((c) => c.type === 'Footer')!;
    expect(footer['on-click-action']!.name).toBe('complete');
    expect(Object.keys(footer['on-click-action']!.payload)).toEqual([...INVOICE_FIELDS]);
  });

  it('asks for a customer and a total, and only those; the due date and remarks are optional', () => {
    const by = Object.fromEntries(children.filter((c) => c.name).map((c) => [c.name!, c]));
    expect(Object.keys(by)).toEqual(['customer', 'total', 'due_date', 'remarks']);
    expect(by.customer).toMatchObject({ type: 'Dropdown', required: true });
    expect(by.total).toMatchObject({ type: 'TextInput', required: true, 'input-type': 'number' });
    expect(by.due_date).toMatchObject({ required: false });
    expect(by.remarks).toMatchObject({ required: false });
  });

  it('tells the person that approving issues the invoice, and where a sales order is invoiced instead', () => {
    const body = (children.find((c) => c.type === 'TextBody') as unknown as { text: string }).text;
    expect(body).toMatch(/approving issues it/i);
    expect(body).toMatch(/sales order/i);
  });
});
