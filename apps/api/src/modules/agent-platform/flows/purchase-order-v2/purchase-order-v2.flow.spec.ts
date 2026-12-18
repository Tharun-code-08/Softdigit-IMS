import { checkFlowJson } from '../flow-json-limits';
import { ITEMS_FIELDS, ITEMS_SCREEN, NEXT_ACTIONS, ORDER_FIELDS, ORDER_SCREEN, PURCHASE_ORDER_V2_FLOW_JSON, REVIEW_SCREEN } from './purchase-order-v2.flow';

type Json = Record<string, unknown>;
const screen = (id: string) => (PURCHASE_ORDER_V2_FLOW_JSON.screens as Json[]).find((s) => s.id === id)!;
const footer = (id: string) => ((screen(id).layout as Json).children as Json[]).find((c) => c.type === 'Footer')!;
const payloadOf = (id: string) => ((footer(id)['on-click-action'] as Json).payload as Json);

describe('the live purchase order form (Flow JSON)', () => {
  it('is within Meta’s documented limits and every reference resolves', () => {
    expect(checkFlowJson(PURCHASE_ORDER_V2_FLOW_JSON)).toEqual([]);
  });

  it('declares what an endpoint form must: the data API version and where each screen may go', () => {
    expect(PURCHASE_ORDER_V2_FLOW_JSON.data_api_version).toBe('3.0');
    expect(PURCHASE_ORDER_V2_FLOW_JSON.routing_model).toEqual({ ORDER: ['ITEMS'], ITEMS: ['REVIEW'], REVIEW: [] });
    // Only forward routes end at a terminal screen, no screen routes to itself (Meta: loop detected), and every routed screen exists.
    const ids = (PURCHASE_ORDER_V2_FLOW_JSON.screens as Json[]).map((s) => s.id as string);
    for (const [from, to] of Object.entries(PURCHASE_ORDER_V2_FLOW_JSON.routing_model)) {
      expect(ids).toContain(from);
      for (const next of to) {
        expect(ids).toContain(next);
        expect(next).not.toBe(from);
      }
    }
  });

  it('sends each screen’s fields to the endpoint by name, with the step that says which screen it was', () => {
    expect(Object.keys(payloadOf(ORDER_SCREEN))).toEqual(['step', ...ORDER_FIELDS]);
    expect(payloadOf(ORDER_SCREEN).step).toBe('order');
    expect(Object.keys(payloadOf(ITEMS_SCREEN))).toEqual(['step', ...ITEMS_FIELDS]);
    expect(payloadOf(ITEMS_SCREEN)).toMatchObject({ step: 'items', product: '${form.product}', next: '${form.next}' });
    expect((footer(ORDER_SCREEN)['on-click-action'] as Json).name).toBe('data_exchange');
  });

  it('ends on a terminal Review screen that completes, and sends no lines of its own', () => {
    expect(screen(REVIEW_SCREEN)).toMatchObject({ terminal: true, success: true });
    expect((footer(REVIEW_SCREEN)['on-click-action'] as Json).name).toBe('complete');
    // The lines live on the server: the phone sends nothing but the completion.
    expect(payloadOf(REVIEW_SCREEN)).toEqual({});
  });

  it('offers the three choices after an item, within the radio group’s limits', () => {
    expect(NEXT_ACTIONS.map((a) => a.id)).toEqual(['add', 'review', 'search']);
    expect(NEXT_ACTIONS.length).toBeLessThanOrEqual(20);
    for (const action of NEXT_ACTIONS) expect(action.title.length).toBeLessThanOrEqual(30);
  });

  it('holds one Footer a screen, as Meta allows', () => {
    for (const s of PURCHASE_ORDER_V2_FLOW_JSON.screens as Json[]) {
      expect(((s.layout as Json).children as Json[]).filter((c) => c.type === 'Footer')).toHaveLength(1);
    }
  });
});
