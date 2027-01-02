import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { Button } from '@/components/ui';
import { scanForDocument, type ScannedProduct } from '@/hooks/use-barcodes';
import { useBusinessTemplate } from '@/hooks/use-catalogue';
import { useUnknownCode } from '@/hooks/use-unknown-code';
import { describeError } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { quantityPlaces } from '@/lib/po-form';
import { isGuestHouse } from '@/lib/pos/till';
import type { ScannedOn } from '@/lib/unknown-code';

/** What became of a scan. `stays`: it is long or has to be acted on, so it can be read in the form too, once the scanner is closed. */
export type Said = { message: string; tone: 'success' | 'error' | 'info'; stays?: boolean };

const SAID_MS = 2500;
/** A refusal is a whole sentence. */
const REFUSED_MS = 6000;

/**
 * Scanning onto the lines of a document, one after the other. The phone answers what it knows, also without a signal, and the scanner stays open for the next
 * one. A code that no product has is asked about, or goes to `onUnknown`:
 *
 *   const scan = useScanLines({ shopId, where: 'issue', title: 'Scan items to issue', onAdd: (product, quantity, words) => { add(product, quantity); return { message: `✓ ${words}`, tone: 'success' }; } });
 *   {scan.problem ? <Muted>{scan.problem}</Muted> : null} {scan.button}
 *   … {scan.scanner}{scan.sheet}
 */
export function useScanLines(options: {
  /** The shop of the document. */
  shopId: string;
  where: ScannedOn;
  title: string;
  /** Of the button. */
  label?: string;
  /** Puts it on a line, or answers why not. `words`: "PEN-1 +12 (1 box = 12 pcs)". */
  onAdd: (product: ScannedProduct, quantity: number, words: string) => Said;
  /** For a document that takes only certain goods, such as those of an order: no product is made for a code then. */
  onUnknown?: (code: string) => Said;
  /** For a document about one product: the scanner closes once that is found, and stays open after a refusal. */
  once?: boolean;
  /** Over the box for typing a code. It says when a number of it has the keyboard: the camera waits then. */
  panel?: (onTyping: (isTyping: boolean) => void) => ReactNode;
}): { button: ReactNode; scanner: ReactNode; sheet: ReactNode; problem: string | null } {
  const { shopId, where, title, label = 'Scan barcode', once = false, panel } = options;
  // Scans arrive between two renders.
  const latest = useRef(options);
  latest.current = options;
  const businessTemplate = useBusinessTemplate();
  const places = where === 'count' ? quantityPlaces(isGuestHouse({ businessTemplate })) : undefined;
  const [isOpen, setOpen] = useState(false);
  const [isTyping, setTyping] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function tell(next: Said): void {
    if (timer.current) clearTimeout(timer.current);
    setSaid(next);
    setProblem(next.stays ? next.message : null);
    // Felt after the short buzz of each scan, so that nobody has to look.
    if (next.tone === 'error') haptics.error();
    else if (next.tone === 'info') haptics.warning();
    timer.current = setTimeout(() => setSaid(null), next.tone === 'success' ? SAID_MS : REFUSED_MS);
  }
  function open(): void {
    setSaid(null);
    setProblem(null);
    setTyping(false);
    setOpen(true);
  }

  const unknown = useUnknownCode({ shopId, where, onResolved: (product) => tell(latest.current.onAdd(product, 1, `${product.productCode} added`)) });
  async function onScanned(code: string): Promise<boolean> {
    try {
      const result = await scanForDocument(code, latest.current.shopId || undefined, { phoneFirst: true, places });
      const { onAdd, onUnknown } = latest.current;
      if (result.kind === 'add') {
        const said = onAdd(result.product, result.quantity, result.message);
        tell(said);
        // The scanner closes itself then, with its keyboard.
        return once && said.tone === 'success';
      }
      if (result.kind === 'refused') tell({ message: result.message, tone: 'error' });
      // Nobody has been asked, so it is not known to be new.
      else if (result.kind === 'not-here') tell({ message: result.message, tone: 'error', stays: true });
      else if (result.kind === 'unknown' && onUnknown) tell(onUnknown(result.barcode));
      else if (result.kind === 'unknown') {
        setOpen(false);
        unknown.offer(result.barcode, result.policy);
      }
    } catch (error) {
      // Closed, so that it is seen in the form.
      setOpen(false);
      setProblem(describeError(error, 'Could not look up the scanned barcode.').message);
    }
    // It stays open for the next one, or for another try.
    return false;
  }

  return {
    button: <Button label={label} icon="barcode-outline" variant="secondary" onPress={open} />,
    scanner: (
      <BarcodeScanner
        visible={isOpen}
        continuous={!once}
        title={title}
        statusMessage={said?.message}
        statusTone={said?.tone}
        panel={panel?.(setTyping)}
        isPaused={isTyping}
        onClose={() => setOpen(false)}
        onScanned={onScanned}
      />
    ),
    sheet: unknown.sheet,
    problem,
  };
}
