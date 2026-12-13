import '@testing-library/jest-dom/vitest';
import { blockNetwork, failOnUnmockedRequests } from './network-guard';

// No test can reach the network; see network-guard.ts.
blockNetwork();

// Registered first, so it runs last: Testing Library's unmount hook is registered later, and after hooks run in
// reverse order. A request a page sends while it unmounts counts against this test.
afterEach(failOnUnmockedRequests);

/*
 * The company's GST pricing setting (MRP-inclusive or not) is a server query. Component tests run without a
 * query client and expect GST added on top, so it reads as off here; the inclusive maths has its own unit tests
 * (src/lib/mrp-pricing.test.ts), and a test can override this mock to cover the inclusive screens.
 */
vi.mock('@/hooks/use-tax-pricing', () => ({
  PRICES_INCLUDE_TAX_KEY: 'tax.pricesIncludeTax',
  usePricesIncludeTax: () => false,
  useSetPricesIncludeTax: () => ({ mutate: vi.fn(), isPending: false }),
}));

// jsdom has none of these; the styled dropdowns (Radix Select) call them when they open.
if (typeof Element !== 'undefined') {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
}
