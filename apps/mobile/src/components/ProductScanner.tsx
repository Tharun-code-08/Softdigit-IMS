import { useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { ProductSheet } from '@/components/ProductSheet';
import { lookupBarcode, type ScannedProduct } from '@/hooks/use-barcodes';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useUnknownCode } from '@/hooks/use-unknown-code';
import { describeError } from '@/lib/errors';

/** Scans a code from anywhere, and shows what it is. A code that no product has can be given to one, or to a new one. */
export function ProductScanner({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { shopId } = useShopScope();
  const [found, setFound] = useState<ScannedProduct | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Somebody who closes the scanner while a code is looked up wants no window any more.
  const isOpen = useRef(visible);
  isOpen.current = visible;
  // No document says which shop it is about: whoever has several chooses one for a new product.
  const unknown = useUnknownCode({ shopId: '', where: 'products', onResolved: ({ id }) => router.push(`/products/${id}` as Href) });

  async function onScanned(code: string): Promise<boolean> {
    setProblem(null);
    try {
      const result = await lookupBarcode(code, shopId || undefined);
      if (!isOpen.current) return true;
      if (result.found) setFound(result.product);
      else unknown.offer(result.barcode, result.policy ?? 'ASK');
      return true;
    } catch (error) {
      if (isOpen.current) setProblem(describeError(error, 'Could not look up the barcode.').message);
      return false;
    }
  }
  function close() {
    setProblem(null);
    onClose();
  }
  return (
    <>
      <BarcodeScanner visible={visible} title="Scan a product" onClose={close} onScanned={onScanned} statusMessage={problem} statusTone="error" />
      {/* Once the camera is closed: a window opens over the page, and not over another window. */}
      {found && !visible ? <ProductSheet product={found} onClose={() => setFound(null)} /> : null}
      {visible ? null : unknown.sheet}
    </>
  );
}
