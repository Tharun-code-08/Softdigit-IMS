import { FLOW_JSON_VERSION } from './add-product.flow';
import { checkFlowJson } from './flow-json-limits';
import { OTHER_CUSTOMER, SALES_ITEMS_MAX_CHARS, SALES_ORDER_FIELDS, SALES_ORDER_FLOW_JSON, SALES_ORDER_SCREEN } from './sales-order.flow';

describe('the sales order flow', () => {
  const screen = SALES_ORDER_FLOW_JSON.screens[0]!;
  const children = screen.layout.children as Array<{ type: string; name?: string; required?: boolean; 'max-length'?: string; 'helper-text'?: string; 'on-click-action'?: { name: string; payload: Record<string, string> } }>;

  it('keeps to Meta’s documented limits and declares everything it uses', () => {
    expect(checkFlowJson(SALES_ORDER_FLOW_JSON)).toEqual([]);
  });

  it('is endpoint-free on the same Flow JSON version as the other forms', () => {
    expect(SALES_ORDER_FLOW_JSON.version).toBe(FLOW_JSON_VERSION);
    expect(SALES_ORDER_FLOW_JSON).not.toHaveProperty('data_api_version');
    expect(JSON.stringify(SALES_ORDER_FLOW_JSON)).not.toContain('data_exchange');
  });

  it('is one terminal screen that completes with every field, by the name the server reads', () => {
    expect(SALES_ORDER_FLOW_JSON.screens).toHaveLength(1);
    expect(screen).toMatchObject({ id: SALES_ORDER_SCREEN, terminal: true, success: true });
    const footer = children.find((c) => c.type === 'Footer')!;
    expect(footer['on-click-action']!.name).toBe('complete');
    expect(Object.keys(footer['on-click-action']!.payload)).toEqual([...SALES_ORDER_FIELDS]);
  });

  it('the customer is a dropdown, the items a text area that teaches the shape (price optional) within 600 characters', () => {
    const by = Object.fromEntries(children.filter((c) => c.name).map((c) => [c.name!, c]));
    expect(by.customer).toMatchObject({ type: 'Dropdown', required: true });
    expect(by.items).toMatchObject({ type: 'TextArea', required: true, 'max-length': String(SALES_ITEMS_MAX_CHARS) });
    expect(by.items!['helper-text']).toMatch(/name, quantity, price/);
    expect(by.customer_name).toMatchObject({ type: 'TextInput', required: false });
    expect(by.remarks).toMatchObject({ type: 'TextInput', required: false });
    expect(SALES_ITEMS_MAX_CHARS).toBeLessThanOrEqual(600);
  });

  it('has no warehouse, date or total field: the order is raised in the customer’s warehouse, today, at the product’s prices unless one is typed', () => {
    expect(children.filter((c) => c.name).map((c) => c.name)).toEqual(['customer', 'customer_name', 'items', 'remarks']);
  });

  it('offers a way to type a customer who is not in the list, whose id cannot be a real customer id', () => {
    expect(OTHER_CUSTOMER.id).toBe('__other__');
    expect(OTHER_CUSTOMER.title.length).toBeLessThanOrEqual(30);
  });
});
