/**
 * Where the person is in the app, as one line for the model, so "this", "these" and "here" have something to point at
 * ("which of these is overdue?" on the Invoices page). The web app sends the route it is on; only routes listed here
 * count, a record id only if it is a UUID, and nothing else of the path (or its query) goes to the model. The line says
 * where the person is, not what is on the page: any figure still comes from a tool, with the person's own permissions.
 */

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** A page of the app, by its route, named as the sidebar names it. */
const PAGES: { pattern: RegExp; label: string; record?: string }[] = [
  { pattern: /^\/$/, label: 'the Home dashboard' },
  { pattern: /^\/products(\/new)?$/, label: 'the Products page' },
  { pattern: /^\/stock(\/[a-z-]+)?$/, label: 'the Stock overview' },
  { pattern: /^\/goods-receipts(\/new)?$/, label: 'the Goods Receipt page' },
  { pattern: /^\/goods-issues(\/new)?$/, label: 'the Goods Issues page' },
  { pattern: /^\/stock-transfers(\/new)?$/, label: 'the Stock transfers page' },
  { pattern: /^\/stocktakes(\/new)?$/, label: 'the Stock counts page' },
  { pattern: new RegExp(`^/stocktakes/(${UUID})(/report)?$`, 'i'), label: 'a stock count', record: 'stock count' },
  { pattern: /^\/purchase-orders(\/new)?$/, label: 'the Purchase orders page' },
  { pattern: /^\/suppliers(\/new)?$/, label: 'the Suppliers page' },
  { pattern: /^\/customers(\/new)?$/, label: 'the Customers page' },
  { pattern: /^\/sales-orders(\/new)?$/, label: 'the Sales orders page' },
  { pattern: /^\/invoices(\/new)?$/, label: 'the Invoices page' },
  { pattern: new RegExp(`^/invoices/(${UUID})$`, 'i'), label: 'one invoice', record: 'invoice' },
  { pattern: /^\/reports(\/[a-z-]+)?$/, label: 'the Reports page' },
];

/** The line for the model, or null when the route is unknown or not a route at all. */
export function pageNote(route: unknown): string | null {
  if (typeof route !== 'string' || route.length > 200) return null;
  const path = route.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
  for (const page of PAGES) {
    const match = page.pattern.exec(path);
    if (!match) continue;
    const id = page.record ? match[1] : undefined;
    return id
      ? `The person is looking at ${page.label} (${page.record} id ${id.toLowerCase()}). "This" or "it" may mean that record: use the tools to read it, and if they might mean something else, ask.`
      : `The person is on ${page.label}. "Here", "this page" or "these" mean what is listed there: look it up with the tools. Ask only if the page does not settle what they mean.`;
  }
  return null;
}
