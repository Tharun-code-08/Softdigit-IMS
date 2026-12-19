import type { LedgerPort } from './ledger-port';

/** A `LedgerPort` for unit specs: every method is a jest mock that resolves to nothing. Assert on the facts it got. */
export function ledgerPortStub(): { [K in keyof LedgerPort]: jest.Mock<Promise<void>, Parameters<LedgerPort[K]>> } {
  const resolved = () => jest.fn().mockResolvedValue(undefined);
  return {
    onStockReceived: resolved(),
    onStockIssued: resolved(),
    onStockIssueReturned: resolved(),
    onStockTransferred: resolved(),
    onStockCounted: resolved(),
    onStockWrittenOff: resolved(),
    onStockAdjusted: resolved(),
    onCostOfSale: resolved(),
    onLandedCostPosted: resolved(),
    onStockRevalued: resolved(),
    onCustomerReturnReceived: resolved(),
    onSupplierReturnShipped: resolved(),
  };
}
