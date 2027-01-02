import { useEffect, useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { ProductSheet } from '@/components/ProductSheet';
import { lookupBarcode, type ScannedProduct } from '@/hooks/use-barcodes';
import { findSerial, useSerialsOn } from '@/hooks/use-serials';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useUnknownCode } from '@/hooks/use-unknown-code';
import { describeError } from '@/lib/errors';
import { hasPermission } from '@/lib/permissions';
import type { SerialUnit } from '@/lib/serial-units';
import { useAuthStore } from '@/store/authStore';

/** The units with this serial number. None for whoever may not look at them any more, which the phone can hear late: the code can still be given to a product. */
async function unitsWith(code: string): Promise<SerialUnit[]> {
  try {
    return (await findSerial(code)).units;
  } catch (error) {
    if (describeError(error).status === 403) return [];
    throw error;
  }
}

/**
 * Scans a code from anywhere, and shows what it is. A code that no product has can be the serial number of one unit, such as the IMEI of a phone: then that
 * opens. Any other can be given to a product, or to a new one.
 */
export function ProductScanner({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { shopId } = useShopScope();
  const hasSerials = useSerialsOn();
  const findsUnits = useAuthStore((state) => hasPermission(state.user, 'shop:read')) && hasSerials;
  const [found, setFound] = useState<ScannedProduct | null>(null);
  /** The page of what was found. It opens once the camera is closed. */
  const [page, setPage] = useState<string | null>(null);
  useEffect(() => {
    if (visible || page === null) return;
    setPage(null);
    router.push(page as Href);
  }, [visible, page]);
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
      // Before a new product is offered for it. Without an answer nobody knows, and the reason is said below.
      const units = result.found || !findsUnits ? [] : await unitsWith(result.barcode);
      if (!isOpen.current) return true;
      if (result.found) setFound(result.product);
      else if (units.length > 0) setPage(units.length === 1 ? `/serial-numbers/${units[0].id}` : `/serial-numbers?search=${encodeURIComponent(result.barcode)}`);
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
