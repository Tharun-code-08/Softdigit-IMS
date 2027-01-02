import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ChoiceField, TextField } from '@/components/kit/Fields';
import { Buttons, Words } from '@/components/kit/Parts';
import { LineHeader } from '@/components/LineHeader';
import { Button, Card, Muted } from '@/components/ui';
import { barcodeFromCode, refreshBarcodes, useProductBarcodes, type ProductBarcodeRow } from '@/hooks/use-barcodes';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useProductUnits } from '@/hooks/use-product-units';
import { describeError, NotSentError } from '@/lib/errors';
import { labelCount, labelOf, packName, type LabelPack, type QueueEntry } from '@/lib/labelSheet';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { NOT_SENT_OFFLINE } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

type Choice = Pick<QueueEntry, 'pack' | 'barcode'>;

/** One product in the queue of the labels: how many, and when somebody asks for it, for a piece or a pack and with which code. */
export function LabelEntry({ entry, onCount, onChoose, onRemove }: { entry: QueueEntry; onCount: (count: string) => void; onChoose: (choice: Choice) => void; onRemove: () => void }) {
  const { product, count, pack } = entry;
  const [isOpen, setOpen] = useState(false);
  const label = labelOf(entry);
  const what = pack ? packName(pack) : `1 ${product.uom}`;
  return (
    <Card>
      <LineHeader title={`${product.productCode} ${product.description}`} detail={`For ${what} · ${label.code === null ? 'no barcode yet' : `code ${label.code}`}`} onRemove={onRemove} />
      <TextField label="Labels" keyboardType="number-pad" maxLength={3} selectTextOnFocus value={count} onChange={onCount} error={labelCount(count) === 0 ? 'Enter a number from 1 to 999' : undefined} accessibilityLabel={`Labels for ${what} of ${product.productCode}`} />
      {isOpen ? <LabelChoices entry={entry} onChoose={onChoose} /> : null}
      <Button label={isOpen ? 'Close the choices' : 'Pack or barcode'} accessibilityLabel={`${isOpen ? 'Close the choices of' : 'Choose the pack or the barcode of'} ${product.productCode}`} variant="ghost" size="sm" onPress={() => setOpen((now) => !now)} />
    </Card>
  );
}

/** The code on the pack, or null while it has none. */
const codeOfPack = (rows: readonly ProductBarcodeRow[], { uomId }: LabelPack): string | null => rows.find(({ uom }) => uom?.id === uomId)?.barcode ?? null;

/** What is asked of the server only once somebody wants to choose: a receipt can bring many products into the queue. */
function LabelChoices({ entry: { product, pack, barcode }, onChoose }: { entry: QueueEntry; onChoose: (choice: Choice) => void }) {
  const { id, productCode } = product;
  const units = useProductUnits(id);
  const codes = useProductBarcodes(id);
  const user = useAuthStore((state) => state.user);
  const isReadOnly = useReadOnlyPlan();
  const [isMaking, setMaking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const rows = codes.data;

  // A barcode that the pack has got, here or by somebody else, goes onto its labels.
  const latest = useRef(onChoose);
  latest.current = onChoose;
  useEffect(() => {
    if (!pack || !rows) return;
    const now = codeOfPack(rows, pack);
    if (now !== barcode) latest.current({ pack, barcode: now });
  }, [rows, pack, barcode]);

  async function make(of: LabelPack): Promise<void> {
    setMaking(true);
    setProblem(null);
    try {
      if (!isOnline()) throw new NotSentError(NOT_SENT_OFFLINE);
      await barcodeFromCode(id, of.uomId);
    } catch (error) {
      setProblem(describeError(error).message);
    } finally {
      // Also after a lost answer: it is there then, or can be made once more.
      await refreshBarcodes();
      setMaking(false);
    }
  }

  const failed = units.data === undefined && units.isError ? units.error : rows === undefined && codes.isError ? codes.error : null;
  if (failed) {
    return (
      <Buttons>
        <Muted>{`Could not load the packs and barcodes. ${describeError(failed).message}`}</Muted>
        <Button label="Try again" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Load the packs and barcodes of ${productCode} again`} onPress={() => void Promise.all([units.refetch(), codes.refetch()])} />
      </Buttons>
    );
  }
  if (!units.data || !rows) return <Muted>Loading…</Muted>;

  const { stockUnit, packs } = units.data;
  const main = rows.find(({ uom, isPrimary }) => !uom && isPrimary)?.barcode ?? rows.find(({ uom }) => !uom)?.barcode;
  const own = main === undefined || main === productCode ? null : main;
  if (packs.length === 0 && own === null) return <Muted>This product has no packs, and no barcode beside its code.</Muted>;
  const canMake = hasPermission(user, 'product:write') && !isReadOnly;
  return (
    <View>
      {packs.length > 0 ? (
        <ChoiceField
          label="For"
          value={pack?.uomId ?? 'piece'}
          onChange={(chosen) => {
            const next = packs.find(({ uomId }) => uomId === chosen) ?? null;
            onChoose({ pack: next, barcode: next ? codeOfPack(rows, next) : null });
          }}
          choices={[{ value: 'piece', title: stockUnit || product.uom }, ...packs.map((one) => ({ value: one.uomId, title: packName(one) }))]}
        />
      ) : null}
      {pack && barcode === null ? (
        <View style={styles.missing}>
          <Words>{`No ${pack.code} barcode yet.${canMake ? '' : ' Ask somebody who can change products to make one.'}`}</Words>
          {canMake ? <Button label="Make one" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Make a barcode for ${packName(pack)} of ${productCode}`} loading={isMaking} onPress={() => void make(pack)} /> : null}
        </View>
      ) : null}
      {problem ? <Muted style={styles.problem}>{problem}</Muted> : null}
      {!pack && own !== null ? (
        <ChoiceField
          label="Code on the label"
          value={barcode === null ? 'code' : 'own'}
          onChange={(chosen) => onChoose({ pack: null, barcode: chosen === 'own' ? own : null })}
          choices={[{ value: 'code', title: 'Product code', body: productCode }, { value: 'own', title: 'Its own barcode', body: own }]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  missing: { gap: spacing.xs, marginBottom: spacing.md },
  problem: { color: colors.danger, marginBottom: spacing.sm },
});
