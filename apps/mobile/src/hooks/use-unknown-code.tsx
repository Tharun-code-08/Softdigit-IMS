import { useState, type ReactNode } from 'react';
import { UnknownCodeSheet, type SolvedBy } from '@/components/UnknownCodeSheet';
import type { ScannedProduct } from '@/hooks/use-barcodes';
import type { UnknownBarcodePolicy } from '@/lib/scan-add';
import type { ScannedOn } from '@/lib/unknown-code';

/**
 * What a screen that scans does with a code that no product has. Close the scanner first, as the window opens over the page:
 *
 *   const unknown = useUnknownCode({ shopId, where: 'receipt', onResolved: (product) => addLine(product) });
 *   if (result.kind === 'unknown') { closeScanner(); return unknown.offer(result.barcode, result.policy); }
 *   … {unknown.sheet}
 *
 * `onResolved` gets the product once it has the code, and how: a product that is 'new' is in no count that had begun before. At the
 * till the window also asks how much of it there is.
 */
export function useUnknownCode({ shopId, where, onResolved }: {
  /** The shop of the document, '' where there is none: a new product then asks for it. */
  shopId: string;
  where: ScannedOn;
  onResolved: (product: ScannedProduct, by: SolvedBy) => void;
}): { offer: (code: string, policy: UnknownBarcodePolicy) => void; isOpen: boolean; sheet: ReactNode } {
  const [asked, setAsked] = useState<{ code: string; policy: UnknownBarcodePolicy } | null>(null);
  const close = () => setAsked(null);
  return {
    offer: (code, policy) => setAsked({ code, policy }),
    isOpen: asked !== null,
    sheet: asked ? (
      <UnknownCodeSheet
        key={asked.code}
        code={asked.code}
        policy={asked.policy}
        shopId={shopId}
        where={where}
        onResolved={(product, by) => {
          close();
          onResolved(product, by);
        }}
        onClose={close}
      />
    ) : null,
  };
}
