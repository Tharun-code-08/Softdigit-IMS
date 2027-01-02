import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { FormSection } from '@/components/FormSection';
import type { FieldOf } from '@/components/forms/field-of';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { Words } from '@/components/kit/Parts';
import { ProductPicker } from '@/components/ProductPicker';
import { ReceiptLineCard } from '@/components/ReceiptLineCard';
import { ScannedLine } from '@/components/ScannedLine';
import { Button, Card, Muted } from '@/components/ui';
import type { Product } from '@/hooks/use-products';
import { useScanLines, type Said } from '@/hooks/use-scan-lines';
import { useSerialsOn } from '@/hooks/use-serials';
import type { StorageLocation } from '@/hooks/use-storage-locations';
import { useUndo } from '@/hooks/use-undo';
import type { FieldErrors } from '@/lib/errors';
import { companyToday } from '@/lib/kit/clock';
import { parseQuantity } from '@/lib/quantity';
import { lineName } from '@/lib/queued-form';
import {
  addToReceipt, countedProducts, enteredOf, isOver, neededBy, notAddedWords, rateOf, splitLine, withAllCame, withOther, withoutFilled, withoutReceiptLine, withReceiptLineBack, type OtherScan, type ReceiptLine,
} from '@/lib/receipt-form';
import { addQuantity } from '@/lib/scan-add';
import { colors, spacing } from '@/theme';

/** What a new receipt and the change of one have in common beside the lines. */
export function ReceiptHeadFields({ supplierRef, grDate, remarks, children }: {
  supplierRef: FieldOf<string>;
  grDate: FieldOf<string>;
  remarks: FieldOf<string>;
  /** Between the day and the remarks. */
  children?: ReactNode;
}) {
  return (
    <>
      <TextField label="Supplier reference" placeholder="Supplier’s invoice or order number" {...supplierRef} />
      <DayField label="Receipt date" {...grDate} max={companyToday()} />
      {children}
      <TextField label="Remarks" placeholder="Optional notes" multiline {...remarks} />
    </>
  );
}

type Received = Pick<Product, 'id' | 'productCode' | 'description' | 'uom'> & { purchasePrice?: unknown; isSerialised?: boolean; expiryTracking?: Product['expiryTracking'] };
/** The order that the receipt is against, as far as it could be read. */
export type OrderLines = {
  /** What it still waits for, by product. Null while nobody knows: then nothing can be scanned. */
  left: ReadonlyMap<string, number> | null;
  /** What waits on this phone in other receipts for it. */
  waiting: ReadonlyMap<string, number>;
};

/**
 * The lines of a goods receipt: scanned, typed, or all at once. Against an order they are counted up to what it still waits for, and nothing goes past that.
 * `others` is what was scanned and is not on the order.
 */
export function ReceiptLines({ lines, others, order, shopId, storage, error, errorsOf, locked, looks, lookedAt, onLines, onOthers }: {
  lines: ReceiptLine[];
  others: OtherScan[];
  /** Null for a receipt without an order. */
  order: OrderLines | null;
  shopId: string;
  /** As `useAreasOfShop` answers. */
  storage: { areas: readonly StorageLocation[]; hint: string };
  error?: string;
  errorsOf: (index: number) => FieldErrors;
  locked: boolean;
  looks: number;
  /** The line that the page goes to. */
  lookedAt?: string | null;
  onLines: (lines: ReceiptLine[]) => void;
  onOthers: (others: OtherScan[]) => void;
}) {
  const hasSerials = useSerialsOn();
  const offerUndo = useUndo(!locked);
  const isForOrder = order !== null;
  const places = storage.areas.filter(({ isActive }) => isActive);
  /** The product that was scanned last, by its line. None after goods that have no line, or their number would be typed for the one before. */
  const [last, setLast] = useState('');

  // As they are right now, for scans and taps that arrive between two renders.
  const linesNow = useRef(lines);
  linesNow.current = lines;
  const othersNow = useRef(others);
  othersNow.current = others;
  function write(next: ReceiptLine[]): void {
    linesNow.current = next;
    onLines(next);
  }
  function writeOthers(next: OtherScan[]): void {
    othersNow.current = next;
    onOthers(next);
  }
  const changeLine = (lineId: string, patch: Partial<ReceiptLine>) => write(linesNow.current.map((line) => (line.lineId === lineId ? { ...line, ...patch } : line)));

  /** Puts a product that was scanned or picked on its line, and answers what became of it. */
  function add(product: Received, quantity: number, words: string): Said {
    const { id, productCode: code } = product;
    const before = linesNow.current;
    const outcome = addToReceipt(
      before,
      { productId: id, label: lineName(product), uom: product.uom, purchaseRate: rateOf(product.purchasePrice), serialised: hasSerials && Boolean(product.isSerialised), expiry: product.expiryTracking },
      quantity,
      { order: isForOrder, storageLocationId: places[0]?.id ?? '' },
    );
    setLast(outcome.lines.filter(({ productId }) => productId === id).at(-1)?.lineId ?? '');
    if (!('left' in outcome)) {
      write(outcome.lines);
      return { message: `✓ ${words}`, tone: 'success' };
    }
    // It is on the order, and has no line, as all of it has come or waits on this phone.
    const isDone = outcome.kind === 'not-on-order' && order?.left?.has(id) === true;
    const refused = isDone ? { ...outcome, kind: 'full' as const } : outcome;
    if (refused.kind === 'not-on-order') writeOthers(withOther(othersNow.current, { code, label: lineName(product), quantity }));
    return { message: notAddedWords(refused, { code, quantity, entered: enteredOf(before, id), isWaiting: order?.waiting.has(id) ?? false }), tone: refused.kind === 'full' ? 'info' : 'error', stays: true };
  }
  function addUnknown(code: string): Said {
    setLast('');
    writeOthers(withOther(othersNow.current, { code, label: code, quantity: 1 }));
    return { message: `Not on this order: "${code}"`, tone: 'error', stays: true };
  }
  function removeLine(line: ReceiptLine, at: number): void {
    write(withoutReceiptLine(linesNow.current, line.lineId, isForOrder));
    offerUndo('Line removed', () => write(withReceiptLineBack(linesNow.current, line, at)));
  }
  function allCame(): void {
    const { lines: next, filled } = withAllCame(linesNow.current);
    if (filled.size === 0) return;
    write(next);
    offerUndo('Filled in what was still to come', () => write(withoutFilled(linesNow.current, filled)));
  }
  const allCameOn = (lineId: string) => write(withAllCame(linesNow.current, lineId).lines);

  /** How many more of its product can come. */
  const restOf = ({ productId, remainingQty }: ReceiptLine) => (remainingQty === undefined ? undefined : addQuantity(remainingQty, -enteredOf(lines, productId)));
  function panel(onTyping: (isTyping: boolean) => void): ReactNode {
    const line = lines.find(({ lineId }) => lineId === last);
    if (!line || locked) return null;
    const { lineId, label, uom, quantity, productId, remainingQty } = line;
    const entered = enteredOf(lines, productId);
    const rest = restOf(line);
    const needs = neededBy(line);
    return (
      <ScannedLine
        // Another one for each line, or the digits that are typed would go on into the product that was scanned meanwhile.
        key={lineId}
        label={label}
        count={remainingQty === undefined ? `${entered} ${uom}` : `${entered} of ${remainingQty} ${uom}`}
        quantity={quantity}
        rest={rest}
        note={rest !== undefined && rest < 0 ? `Only ${remainingQty} still to come on this order` : needs ? `Needed before posting: ${needs}` : null}
        onChange={(text) => changeLine(lineId, { quantity: text })}
        onAllCame={remainingQty === undefined ? undefined : () => allCameOn(lineId)}
        onTyping={onTyping}
      />
    );
  }
  const scan = useScanLines({ shopId, where: 'receipt', title: 'Scan items to receive', label: isForOrder ? 'Scan what came' : undefined, onAdd: add, onUnknown: isForOrder ? addUnknown : undefined, panel });

  const progress = order?.left ? countedProducts(lines, order.left) : null;
  const canFill = lines.some((line) => !line.quantity.trim() && (restOf(line) ?? 0) > 0);
  // Nobody knows yet what belongs to the order.
  const isWaiting = order !== null && order.left === null;
  const tools = locked || isWaiting ? null : !shopId ? <Muted>Select a shop first.</Muted> : (
    <View style={styles.tools}>
      {canFill ? (
        <View style={styles.beside}>
          <View style={styles.tool}>{scan.button}</View>
          <View style={styles.tool}><Button label="All of it came" variant="secondary" onPress={allCame} /></View>
        </View>
      ) : scan.button}
    </View>
  );
  return (
    <>
      <MarkedGroup error={error}>
        <FormSection title={isForOrder ? 'Items' : `Items (${lines.length})`} hint={progress ? `${progress.counted} of ${progress.all} counted` : undefined}>
          {isForOrder ? tools : null}
          {scan.problem ? <Muted style={styles.problem}>{scan.problem}</Muted> : null}
          {lines.map((line, index) => (isForOrder && isOver(line) ? null : (
            <ReceiptLineCard
              key={line.lineId}
              line={line}
              entered={enteredOf(lines, line.productId)}
              waiting={order?.waiting.get(line.productId)}
              isForOrder={isForOrder}
              shopId={shopId}
              places={places}
              placeHint={storage.hint || undefined}
              errors={errorsOf(index)}
              looks={looks}
              isLooked={lookedAt === line.lineId}
              disabled={locked}
              onChange={(patch) => changeLine(line.lineId, patch)}
              onAllCame={(restOf(line) ?? 0) > 0 ? () => allCameOn(line.lineId) : undefined}
              onRemove={isForOrder && !isRemovable(line, lines) ? undefined : () => removeLine(line, index)}
              onSplit={() => write(splitLine(linesNow.current, line.lineId))}
            />
          )))}
          {isForOrder ? null : tools}
          {isForOrder || locked || !shopId ? null : <ProductPicker shopId={shopId} placeholder="Type to add a product…" onPick={(product) => void add(product, 1, product.productCode)} />}
        </FormSection>
      </MarkedGroup>
      {others.length > 0 ? (
        <FormSection title="Not on this order">
          <Card>
            {others.map(({ code, label, quantity }) => <Words key={code}>{`${label}: ${quantity}`}</Words>)}
            <Muted>These are not saved with this receipt. Receive them on their own, without the order.</Muted>
            {locked ? null : (
              <Button
                label="Clear this list"
                variant="ghost"
                size="sm"
                onPress={() => {
                  const before = othersNow.current;
                  writeOthers([]);
                  offerUndo('List cleared', () => writeOthers(othersNow.current.reduce<OtherScan[]>(withOther, before)));
                }}
              />
            )}
          </Card>
        </FormSection>
      ) : null}
      {scan.scanner}
      {scan.sheet}
    </>
  );
}

/** Something is typed in it, or it is one of several of its product. */
const isRemovable = ({ lineId, productId, quantity, batchNumber, expiryDate, serials = [] }: ReceiptLine, lines: readonly ReceiptLine[]): boolean =>
  parseQuantity(quantity) > 0 || Boolean(quantity.trim() || batchNumber || expiryDate) || serials.length > 0 || lines.some((other) => other.lineId !== lineId && other.productId === productId);

const styles = StyleSheet.create({
  tools: { marginBottom: spacing.md },
  // Beside each other as far as their words allow.
  beside: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tool: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
  problem: { color: colors.danger, marginBottom: spacing.sm },
});
