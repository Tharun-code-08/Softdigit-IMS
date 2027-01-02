import { useRef, useState } from 'react';
import { confirmAction } from '@/components/ConfirmSheet';
import { SelectSheet } from '@/components/SelectSheet';
import { Button } from '@/components/ui';
import { useStockOf } from '@/hooks/use-low-stock';
import { useOrdering } from '@/hooks/use-ordering';
import type { Product } from '@/hooks/use-products';
import { useShopScope } from '@/hooks/use-shop-scope';
import { comingText, lowStockText, rowOfProduct, type LowStockRow } from '@/lib/low-stock';
import { coveredQuestion, isCovered } from '@/lib/low-stock-ticks';
import { seedLine, unseenSeed } from '@/lib/order-seed';

/** `isSaid`: the server has said what is on its way to this shop. */
type Choice = { row: LowStockRow; isSaid: boolean };

/**
 * "Order this" on a product, or "Ask for it" for whoever may not order: the form opens with it, and with how much is still needed in that shop. Nothing where it is
 * switched off or only groups its sizes, and nothing without the right.
 */
export function OrderThis({ product, onOpen }: {
  product: Product;
  /** Before the form opens: a window closes then. */
  onOpen?: () => void;
}) {
  const { canOrder, canAsk, open } = useOrdering();
  const { shops, listShopId } = useShopScope();
  const { readAgain } = useStockOf(product.id);
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [isReading, setReading] = useState(false);
  const isBusy = useRef(false);
  if (!product.isActive || product.isTemplate || shops.length === 0 || !(canOrder || canAsk)) return null;

  async function openFor({ row, isSaid }: Choice): Promise<void> {
    if (isCovered(row) && !(await confirmAction(coveredQuestion(row)))) return;
    const line = seedLine(row);
    const supplier = canOrder && row.lastSupplier?.id ? { id: row.lastSupplier.id, supplierName: row.lastSupplier.name } : null;
    onOpen?.();
    open(canOrder ? 'order' : 'request', { shopId: row.shopId ?? '', supplier, lines: [isSaid ? line : unseenSeed(line)] });
  }
  async function begin(): Promise<void> {
    if (isBusy.current) return;
    isBusy.current = true;
    setReading(true);
    const said = await readAgain();
    isBusy.current = false;
    setReading(false);
    const all = shops.map(({ id }): Choice => {
      const row = said?.find(({ shopId }) => shopId === id);
      return { row: row ?? rowOfProduct(product, id), isSaid: row !== undefined };
    });
    const isKept = ({ row: { shopId }, isSaid }: Choice) => isSaid || (!said && product.plants?.some((shop) => shop.shopId === shopId && shop.isActive !== false) === true);
    const ofList = all.filter(({ row }) => row.shopId === listShopId);
    const kept = all.filter(isKept);
    const offered = ofList.length > 0 ? ofList : kept.length > 0 ? kept : all;
    if (offered.length === 1) await openFor(offered[0]);
    else setChoices(offered);
  }

  const words = canOrder ? 'Order this' : 'Ask for it';
  return (
    <>
      <Button label={words} icon="document-text-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`${words}: ${product.description}`} onPress={() => void begin()} loading={isReading} />
      <SelectSheet
        visible={choices !== null}
        title="For which shop?"
        value="-"
        options={(choices ?? []).map(({ row }) => ({ value: row.shopId ?? '', label: shops.find(({ id }) => id === row.shopId)?.shopName ?? 'Another shop', description: [lowStockText(row), comingText(row)].filter(Boolean).join(' · ') }))}
        onSelect={(id) => {
          const chosen = choices?.find(({ row }) => row.shopId === id);
          if (chosen) void openFor(chosen);
        }}
        onClose={() => setChoices(null)}
      />
    </>
  );
}
