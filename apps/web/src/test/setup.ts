import '@testing-library/jest-dom/vitest';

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
