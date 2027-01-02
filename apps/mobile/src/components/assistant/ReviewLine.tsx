import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Chip } from './MissingFields';
import { Button, Card, Input, Muted } from '@/components/ui';
import { REVIEW_WORDS } from '@/lib/assistant-words';
import { formatCurrency } from '@/lib/format';
import { CONDITIONS, lineBlockers, reviewShape, setEdit, typedNumber, type DraftLine, type DraftView, type LineField, type ListEdit } from '@/lib/list-draft';
import { colors, spacing, typography } from '@/theme';

/** Something is typed that is not saved yet. `isLost`: it would not be saved on leaving the page either, as it is no number or there is no signal. */
export type OnDirty = (id: string, dirty: boolean, isLost: boolean) => void;

type EditBoxProps = {
  /** Tells the boxes apart, for knowing whether something typed is not saved yet. */
  id: string;
  label: string;
  /** What the server holds now. */
  value: string;
  numeric?: boolean;
  /** Clearing the box is a change of its own. */
  allowEmpty?: boolean;
  online: boolean;
  /** A change is on its way to the server. */
  saving: boolean;
  /** The change for what was typed, or null when there is none. */
  make: (text: string) => ListEdit | null;
  onEdit: (edits: ListEdit[]) => void;
  onDirty: OnDirty;
  wide?: boolean;
};

/** One figure or word of a draft, saved on leaving the box; afterwards it shows what the server kept. */
export function EditBox({ id, label, value, numeric, allowEmpty, online, saving, make, onEdit, onDirty, wide }: EditBoxProps) {
  const [text, setText] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  /** The person has typed something of their own here. Without it the box only ever shows the server's figure. */
  const [typed, setTyped] = useState(false);

  // A change elsewhere can move this figure, also while the box has the cursor: it follows unless something was typed.
  useEffect(() => {
    if (saving || typed) return;
    setText(value);
    setProblem(null);
  }, [value, saving, typed]);

  const dirty = typed && text.trim() !== value.trim();
  useEffect(() => () => onDirty(id, false, false), [id, onDirty]);

  function reset() {
    setTyped(false);
    setText(value);
    setProblem(null);
  }

  const said = text.trim();
  const counts = dirty && (!!said || !!allowEmpty);
  const usable = counts && (!numeric || typedNumber(said) !== null);
  const change = usable ? make(said) : null;
  // The same figure written in another way is no change.
  const isLost = counts && (!usable || (change !== null && !online));
  useEffect(() => onDirty(id, dirty, isLost), [id, dirty, isLost, onDirty]);

  // Leaving the screen takes the box away without leaving it first: what was typed is saved then, once.
  const leftover = useRef<(() => void) | null>(null);
  useEffect(() => {
    leftover.current = change ? () => onEdit([change]) : null;
  });
  useEffect(() => () => leftover.current?.(), []);

  function commit() {
    if (!dirty || (!said && !allowEmpty)) return reset();
    if (numeric && typedNumber(said) === null) return setProblem(REVIEW_WORDS.notANumber);
    if (!change) return reset();
    leftover.current = null;
    setTyped(false);
    onEdit([change]);
  }

  return (
    <View style={wide ? styles.wide : styles.half}>
      <Muted style={styles.small}>{label}</Muted>
      <Input
        value={text}
        onChangeText={(next) => {
          setText(next);
          setTyped(next.trim() !== value.trim());
          setProblem(null);
        }}
        onBlur={commit}
        editable={online}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        returnKeyType="done"
        accessibilityLabel={label}
        style={styles.input}
      />
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
    </View>
  );
}

const shown = (value: number | string | null | undefined) => (value === null || value === undefined ? '' : String(value));

type Props = {
  view: DraftView;
  line: DraftLine;
  mayAddProducts: boolean;
  online: boolean;
  saving: boolean;
  onEdit: (edits: ListEdit[]) => void;
  onDirty: OnDirty;
  onPickProduct: (line: DraftLine) => void;
  onScan: (line: DraftLine) => void;
};

/** One line of a list: what was read, what it was matched to, what stops it, and every way to put it right. */
export function ReviewLine({ view, line, mayAddProducts, online, saving, onEdit, onDirty, onPickProduct, onScan }: Props) {
  const shape = reviewShape(view.action);
  const blockers = lineBlockers(view, line);
  const heading = `${line.index}. ${line.label ?? line.name}`;

  if (line.removed) {
    return (
      <Card style={[styles.card, styles.removed]}>
        <Text style={styles.name}>{heading}</Text>
        <Muted style={styles.small}>{line.removedWhy === 'crossed_out' ? REVIEW_WORDS.crossedOut : REVIEW_WORDS.leftOut}</Muted>
        <View style={styles.buttons}>
          <Button label={REVIEW_WORDS.putBack} size="sm" variant="secondary" fullWidth={false} disabled={!online} onPress={() => onEdit([{ op: 'restore', line: line.index }])} />
        </View>
      </Card>
    );
  }

  const box = (field: LineField, label: string, value: number | string | null | undefined, numeric: boolean, wide?: boolean) => (
    <EditBox
      id={`${line.index}-${field}`}
      label={label}
      value={shown(value)}
      numeric={numeric}
      allowEmpty={field === 'giRef'}
      online={online}
      saving={saving}
      make={(text) => setEdit(line, field, text)}
      onEdit={onEdit}
      onDirty={onDirty}
      wide={wide}
    />
  );
  /** The answer to a unit question is sent even when the number is the one already there. */
  const answerBox = (field: 'pack' | 'quantity', label: string) => (
    <EditBox
      id={`${line.index}-ask`}
      label={label}
      value={field === 'pack' ? shown(line.pack) : ''}
      numeric
      online={online}
      saving={saving}
      make={(text) => {
        const value = typedNumber(text);
        return value === null ? null : { op: 'set', line: line.index, field, value };
      }}
      onEdit={onEdit}
      onDirty={onDirty}
      wide
    />
  );
  const money = view.action === 'price_change';
  const showSelling = shape.sellingPrice === 'always' || (shape.sellingPrice === 'new-product' && line.isNew);
  const mayMakeNew = shape.mayAddNew && mayAddProducts && !line.isNew && (!line.productId || view.action === 'add_products');

  return (
    <Card style={styles.card}>
      <Text style={styles.name}>{heading}</Text>
      {line.written && line.written !== (line.label ?? line.name) ? <Muted style={styles.small}>{REVIEW_WORDS.asRead(line.written)}</Muted> : null}
      <Muted style={styles.small}>{line.productId ? REVIEW_WORDS.onFile : line.isNew ? REVIEW_WORDS.newProduct : REVIEW_WORDS.notMatched}</Muted>
      {line.guessed ? <Text style={styles.warn}>{REVIEW_WORDS.guessed}</Text> : null}
      {line.doubts.map((doubt) => (
        <Text key={doubt.text} style={styles.warn}>
          {doubt.text}
        </Text>
      ))}
      {blockers.map((text) => (
        <Text key={text} style={styles.problem}>
          {text}
        </Text>
      ))}
      <View style={styles.boxes}>
        {line.isNew ? box('name', REVIEW_WORDS.name, line.name, false, true) : null}
        {line.unitAsk?.ask === 'quantity' ? answerBox('quantity', REVIEW_WORDS.howMany(line.unitAsk.unit)) : null}
        {shape.quantity && line.unitAsk?.ask !== 'quantity' ? box('quantity', view.action === 'stocktake' ? REVIEW_WORDS.counted : REVIEW_WORDS.quantity, line.quantity, true) : null}
        {shape.quantity ? box('unit', REVIEW_WORDS.unit, line.unit, false) : null}
        {line.unitAsk?.ask === 'pack' ? answerBox('pack', REVIEW_WORDS.packOf(line.unitAsk.unit, line.unitAsk.written)) : null}
        {shape.rate ? box('rate', view.action === 'add_products' ? REVIEW_WORDS.purchasePrice : REVIEW_WORDS.rate, line.rate, true) : null}
        {showSelling ? box('sellingPrice', money ? REVIEW_WORDS.newSellingPrice : REVIEW_WORDS.sellingPrice, line.sellingPrice, true) : null}
        {shape.expiry && (line.needsExpiry || line.expiry) ? box('expiry', REVIEW_WORDS.expiry, line.expiry, false, true) : null}
        {shape.condition ? box('giRef', REVIEW_WORDS.giRef, line.giRef, false, true) : null}
      </View>
      {shape.condition ? (
        <View>
          <Muted style={styles.small}>{REVIEW_WORDS.condition}</Muted>
          <View style={styles.buttons}>
            {CONDITIONS.map((c) => (
              <Chip
                key={c.value}
                label={c.label}
                selected={line.condition === c.value}
                disabled={!online}
                onPress={() => onEdit([{ op: 'set', line: line.index, field: 'condition', value: c.value }])}
              />
            ))}
          </View>
        </View>
      ) : null}
      {line.was !== undefined && line.was !== null ? <Muted style={styles.small}>{REVIEW_WORDS.was(money ? formatCurrency(line.was) : String(line.was))}</Muted> : null}
      {line.inStock !== undefined && line.inStock !== null ? <Muted style={styles.small}>{REVIEW_WORDS.inStock(String(line.inStock))}</Muted> : null}
      {line.rateFromCatalog && shape.rate ? <Muted style={styles.small}>{REVIEW_WORDS.fromCatalog}</Muted> : null}
      <View style={styles.buttons}>
        {line.guessed || line.doubts.length ? (
          <Button label={REVIEW_WORDS.isRight} size="sm" icon="checkmark" variant="secondary" fullWidth={false} disabled={!online} onPress={() => onEdit([{ op: 'confirm', line: line.index }])} />
        ) : null}
        <Button label={line.productId ? REVIEW_WORDS.pickAnother : REVIEW_WORDS.pickProduct} size="sm" icon="search" variant="secondary" fullWidth={false} disabled={!online} onPress={() => onPickProduct(line)} />
        <Button label={REVIEW_WORDS.scan} size="sm" icon="barcode-outline" variant="secondary" fullWidth={false} disabled={!online} onPress={() => onScan(line)} />
        {mayMakeNew ? <Button label={REVIEW_WORDS.addAsNew} size="sm" variant="secondary" fullWidth={false} disabled={!online} onPress={() => onEdit([{ op: 'make_new', line: line.index, value: true }])} /> : null}
        {line.isNew && shape.mayAddNew && mayAddProducts ? (
          <Button label={REVIEW_WORDS.notNew} size="sm" variant="ghost" fullWidth={false} disabled={!online} onPress={() => onEdit([{ op: 'make_new', line: line.index, value: false }])} />
        ) : null}
        <Button label={REVIEW_WORDS.leaveOut} size="sm" variant="ghost" fullWidth={false} disabled={!online} onPress={() => onEdit([{ op: 'remove', line: line.index }])} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs, marginBottom: spacing.sm },
  removed: { opacity: 0.7 },
  name: { color: colors.text, fontSize: typography.size.base, fontWeight: typography.weight.semibold },
  small: { fontSize: typography.size.xs },
  warn: { color: colors.warning, fontSize: typography.size.sm },
  problem: { color: colors.danger, fontSize: typography.size.sm },
  boxes: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  half: { width: '47%', flexGrow: 1 },
  wide: { width: '100%' },
  input: { marginBottom: 0 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
});
