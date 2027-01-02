import { StyleSheet, View } from 'react-native';
import { Beside } from '@/components/Beside';
import { FormSection } from '@/components/FormSection';
import type { FieldOf } from '@/components/forms/field-of';
import { MarkedGroup, TextField } from '@/components/kit/Fields';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { Card, Muted } from '@/components/ui';
import { useBusinessTemplate } from '@/hooks/use-catalogue';
import { useScanLines } from '@/hooks/use-scan-lines';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopStock } from '@/hooks/use-shop-stock';
import { useUndo } from '@/hooks/use-undo';
import type { FieldErrors } from '@/lib/errors';
import { ISSUE_TYPES, issuedQuantity, needsReason, withIssued, type GiLineDraft } from '@/lib/goods-issue-form';
import { otherUnits } from '@/lib/line-units';
import { backAt } from '@/lib/queued-form';
import { colors, spacing } from '@/theme';

const FOR_AN_ORDER = 'Sales Order';

/** What the goods leave for, and why. `seesSales`: an issue for a sales order is for whoever may read one. */
export function IssueTypeFields({ issueType, otherReason, seesSales }: { issueType: FieldOf<string>; otherReason: FieldOf<string>; seesSales: boolean }) {
  const { value } = issueType;
  const known = ISSUE_TYPES.filter((type) => seesSales || type !== FOR_AN_ORDER || type === value);
  // A document can have a kind that this app does not know. It stays as it is until somebody chooses another one.
  const types: readonly string[] = value === '' || (known as readonly string[]).includes(value) ? known : [value, ...known];
  return (
    <>
      <SelectField label="Issue type" {...issueType} options={types.map((type) => ({ value: type, label: type }))} />
      {needsReason(value) ? <TextField label={value === 'Usage' ? 'Usage reason *' : 'Other reason *'} placeholder="Describe why this issue is being raised" {...otherReason} /> : null}
    </>
  );
}

type Picked = { id: string; productCode: string; description: string; uom: string; isSerialised?: boolean; stockByShop?: Record<string, number>; currentStock?: number };

/** The lines of a goods issue: scanned, picked and typed. In a guest house what is kept in kilograms or litres can be typed in grams or millilitres. */
export function IssueLines({ lines, shopId, stock, error, errorsOf, locked, hint, hasBatches, onLines }: {
  lines: GiLineDraft[];
  shopId: string;
  /** What the shop holds, as far as it is known (`useShopStock`). */
  stock: ReturnType<typeof useShopStock>;
  error?: string;
  errorsOf: (index: number) => FieldErrors;
  locked: boolean;
  hint?: string;
  /** False where the batches are words in the remarks already. */
  hasBatches: boolean;
  /** `change` gets the lines as they are by then: scans and taps arrive between two renders. */
  onLines: (change: (lines: GiLineDraft[]) => GiLineDraft[]) => void;
}) {
  const hasSerials = useSerialsOn();
  const isGuestHouse = useBusinessTemplate() === 'guest-house';
  const offerUndo = useUndo(!locked);
  const changeLine = (productId: string, patch: Partial<GiLineDraft>) => onLines((now) => now.map((line) => (line.productId === productId ? { ...line, ...patch } : line)));
  function add(product: Picked, quantity = 1) {
    stock.note(product);
    onLines((now) => withIssued(now, product, quantity, hasSerials));
  }
  function removeLine(line: GiLineDraft, at: number) {
    onLines((now) => now.filter(({ productId }) => productId !== line.productId));
    offerUndo('Line removed', () => onLines((now) => backAt(now, line, at, ({ productId }) => productId)));
  }
  const scan = useScanLines({
    shopId,
    where: 'issue',
    title: 'Scan items to issue',
    onAdd: (product, quantity, words) => {
      add(product, quantity);
      return { message: `✓ ${words}`, tone: 'success' };
    },
  });

  return (
    <>
      <MarkedGroup error={error}>
        <FormSection title={`Items (${lines.length})`} hint={hint}>
          {scan.problem ? <Muted style={styles.problem}>{scan.problem}</Muted> : null}
          {lines.map((line, index) => {
            const { productId, label, soQty, issueQty, uom, unit, batch, serialised, serials = [] } = line;
            const errors = errorsOf(index);
            const held = stock.stock.get(productId);
            const leaves = issuedQuantity(line);
            // One that was typed in grams goes on so, whatever the settings say by now.
            const hasUnits = unit !== undefined || (isGuestHouse && !serialised && otherUnits(uom).length > 0);
            const hints = [unit !== undefined && leaves > 0 ? `= ${leaves} ${uom}.` : null, held !== undefined && leaves > held ? `This phone shows ${held}${unit === undefined ? '' : ` ${uom}`} in this shop.` : null].filter((text) => text !== null);
            return (
              <Card key={productId}>
                <LineHeader title={label} detail={[soQty > 0 ? `Ordered: ${soQty}` : null, held === undefined ? null : `Available: ${held}${hasUnits ? ` ${uom}` : ''}`].filter(Boolean).join(' · ') || null} onRemove={locked ? undefined : () => removeLine(line, index)} />
                <Beside>
                  <TextField
                    label={uom && !hasUnits ? `Issue quantity (${uom})` : 'Issue quantity'}
                    keyboardType="decimal-pad"
                    value={issueQty}
                    onChange={(text) => changeLine(productId, { issueQty: text })}
                    error={errors.quantity}
                    hint={hints.length > 0 ? hints.join(' ') : undefined}
                    disabled={locked}
                    accessibilityLabel={`Issue quantity of ${label}`}
                  />
                  {hasUnits ? (
                    <SelectField
                      label="Unit"
                      title={`Unit of ${label}`}
                      value={unit ?? uom}
                      options={[uom, ...otherUnits(uom)].map((one) => ({ value: one, label: one }))}
                      // The number stays as it is typed, and what it comes to stands below it.
                      onChange={(chosen) => changeLine(productId, { unit: chosen === uom ? undefined : chosen })}
                      disabled={locked}
                    />
                  ) : null}
                  {hasBatches ? <TextField label="Batch" placeholder="Optional" value={batch} onChange={(text) => changeLine(productId, { batch: text })} disabled={locked} accessibilityLabel={`Batch of ${label}`} /> : null}
                </Beside>
                {serialised ? (
                  <MarkedGroup error={errors.serialNumbers}>
                    <SerialLineButton label={label} quantity={issueQty} mode="out" productId={productId} shopId={shopId || undefined} value={serials} onChange={(numbers) => changeLine(productId, { serials: numbers })} disabled={locked} />
                  </MarkedGroup>
                ) : null}
              </Card>
            );
          })}
          {locked ? null : !shopId ? <Muted>Choose a shop first.</Muted> : (
            <>
              <View style={styles.scan}>{scan.button}</View>
              <ProductPicker shopId={shopId} placeholder="Type to add a product…" withOldStock={false} onPick={(product) => add(product)} />
            </>
          )}
        </FormSection>
      </MarkedGroup>
      {scan.scanner}
      {scan.sheet}
    </>
  );
}

const styles = StyleSheet.create({
  scan: { marginBottom: spacing.md },
  problem: { color: colors.danger, marginBottom: spacing.sm },
});
