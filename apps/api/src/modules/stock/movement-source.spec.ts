import { Prisma, TransactionType } from '@prisma/client';
import { movementSource } from './movement-source';
import { StockService } from './stock.service';

const ID = '11111111-1111-4111-8111-111111111111';

/** The remarks as posting a movement writes them. */
async function written(type: TransactionType, more: { remarks?: string; sourceType?: string; sourceId?: string }) {
  const create = jest.fn(async ({ data }: { data: { remarks: string } }) => data);
  await new StockService({} as never).postMovement({ stockLedger: { create } } as never, {
    type, ref: 'DOC-1', date: new Date(), shopId: 's', productId: 'p', inQty: 0, outQty: new Prisma.Decimal(1), userId: null, ...more,
  });
  return { transactionType: type, remarks: create.mock.calls[0][0].data.remarks };
}

describe('the document behind a stock movement', () => {
  it('is read from what posting a movement wrote, with and without words before it', async () => {
    expect(movementSource(await written(TransactionType.GOODS_ISSUE, { remarks: 'POS sale', sourceType: 'POS_SALE', sourceId: ID }))).toEqual({ type: 'POS_SALE', id: ID });
    expect(movementSource(await written(TransactionType.GOODS_RECEIPT, { sourceType: 'GOODS_RECEIPT', sourceId: ID }))).toEqual({ type: 'GOODS_RECEIPT', id: ID });
    expect(movementSource(await written(TransactionType.ADJUSTMENT, { remarks: 'Lost {"sourceType":"X"} | again', sourceType: 'STOCKTAKE', sourceId: ID }))).toEqual({ type: 'STOCKTAKE', id: ID });
  });

  it('names a damage report as one, and a damaged return as a return', async () => {
    expect(movementSource(await written(TransactionType.DAMAGE, { sourceType: 'GOODS_RETURN', sourceId: ID }))).toEqual({ type: 'DAMAGED_STOCK', id: ID });
    expect(movementSource(await written(TransactionType.DAMAGE, { sourceType: 'CUSTOMER_RETURN', sourceId: ID })).type).toBe('CUSTOMER_RETURN');
  });

  it('is unknown for older rows, and has no id when there is no document', async () => {
    for (const remarks of [null, '', 'Opening stock', 'Broken {"sourceType":']) {
      expect(movementSource({ transactionType: TransactionType.ADJUSTMENT, remarks })).toEqual({ type: null, id: null });
    }
    expect(movementSource(await written(TransactionType.ADJUSTMENT, {}))).toEqual({ type: 'ADJUSTMENT', id: null });
  });
});
