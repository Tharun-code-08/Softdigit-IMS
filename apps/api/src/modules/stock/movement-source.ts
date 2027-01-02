import { TransactionType, type StockLedger } from '@prisma/client';

export type MovementSource = {
  /** What moved the stock, e.g. GOODS_RECEIPT, POS_SALE or STOCKTAKE. Null for movements from before this was kept. */
  type: string | null;
  /** The document itself. For a till sale that is its sales order. */
  id: string | null;
};

const UNKNOWN: MovementSource = { type: null, id: null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How the note begins that `StockService.buildRemarks` puts behind the remarks. */
const NOTE = '{"sourceType":';

/** The document behind a stock movement, from the note at the end of its remarks. */
export function movementSource({ remarks, transactionType }: Pick<StockLedger, 'remarks' | 'transactionType'>): MovementSource {
  const at = remarks?.lastIndexOf(NOTE) ?? -1;
  if (!remarks || at < 0) return UNKNOWN;
  try {
    const { sourceType, sourceId } = JSON.parse(remarks.slice(at)) as { sourceType?: unknown; sourceId?: unknown };
    if (typeof sourceType !== 'string') return UNKNOWN;
    return {
      // A damage report writes itself down as a goods return.
      type: transactionType === TransactionType.DAMAGE && sourceType === 'GOODS_RETURN' ? 'DAMAGED_STOCK' : sourceType,
      // Without a document of its own a movement keeps its number there.
      id: typeof sourceId === 'string' && UUID.test(sourceId) ? sourceId : null,
    };
  } catch {
    return UNKNOWN;
  }
}
