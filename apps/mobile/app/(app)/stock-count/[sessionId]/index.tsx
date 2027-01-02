import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { chooseAction, confirmAction } from '@/components/ConfirmSheet';
import { CountLineCard } from '@/components/CountLineCard';
import { BroughtBack } from '@/components/kit/BroughtBack';
import { ListPage } from '@/components/kit/ListPage';
import { Section, Statuses, Words } from '@/components/kit/Parts';
import { RecordTop } from '@/components/kit/RecordTop';
import { PermissionGate } from '@/components/PermissionGate';
import { SearchBar } from '@/components/SearchBar';
import { showToast } from '@/components/Toast';
import { Button, IconButton, Muted, Screen } from '@/components/ui';
import { scanForDocument } from '@/hooks/use-barcodes';
import { useDropDraft, useFormDraft } from '@/hooks/use-form-draft';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useSerialsOn } from '@/hooks/use-serials';
import { readStocktake, startWithoutClashes, stockCountKeys, useSaveCountLine, useStocktake } from '@/hooks/use-stock-count';
import { useUnknownCode } from '@/hooks/use-unknown-code';
import { useWholeList } from '@/hooks/use-whole-list';
import { describeError } from '@/lib/errors';
import { draftKey } from '@/lib/form-draft';
import { DISCARD_DRAFT } from '@/lib/kit/kept-form';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { rereadRecord } from '@/lib/kit/reread';
import { hasAnyPermission } from '@/lib/permissions';
import { addQuantity } from '@/lib/scan-add';
import {
  canEditLine, clashesFromError, clashSummary, countedSoFar, countingOrder, countProgress, countTitle, inRecount, isCountable, quantityProblem, quantityToSave, unsavedLines, type CountClash, type Stocktake, type StocktakeItem,
} from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

/** What is typed and not saved yet, by the id of the line. */
type Typed = { quantities: Record<string, string>; serials: Record<string, string[]> };
const NOTHING: Typed = { quantities: {}, serials: {} };
const isNothing = ({ quantities, serials }: Typed) => Object.keys(quantities).length === 0 && Object.keys(serials).length === 0;
const without = <T,>(all: Record<string, T>, id: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
const idOf = ({ id }: StocktakeItem) => id;
const SAID_MS = 2500;
/** A full count has thousands of lines, and each letter that is typed draws those on the page anew. */
const DRAWN_SCREENS = 7;
type Said = { message: string; tone: 'success' | 'error' | 'info' };
type Scanned = { id: string; productCode: string };

/**
 * Counting a stock count. It is blind: the system quantity and any difference are never shown while counting,
 * so the number typed is what is on the shelf. A line is saved only when its number changes, because each saved
 * quantity takes a new system figure on the server.
 */
export default function StockCountScreen() {
  const { sessionId: id = '' } = useLocalSearchParams<{ sessionId: string }>();
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const queryClient = useQueryClient();
  const query = useStocktake(id);
  const count = query.data;
  const saveLine = useSaveCountLine(id);
  const usesSerials = useSerialsOn();
  const isApprover = count !== undefined && count.approvalAssigneeId === user?.id;
  const canCount = !isReadOnly && !isApprover && hasAnyPermission(user, 'shop:write', 'stock_count:write');
  const isOpen = count !== undefined && isCountable(count.status);

  const [typed, setTyped] = useState<Typed>(NOTHING);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [isStarting, setStarting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const items = useMemo(() => count?.items ?? [], [count]);
  const isRecount = inRecount(items);
  // In a recount only the lines sent back are shown: those are the only ones that can change.
  const open = useMemo(() => (isRecount ? items.filter(({ recountRequired }) => recountRequired) : items), [items, isRecount]);
  const shown = useMemo(() => countingOrder(open, search), [open, search]);
  const list = useWholeList(query, shown, idOf);
  const unsaved = unsavedLines(open, typed.quantities);
  const unnamed = open.filter(({ id: itemId }) => typed.serials[itemId] !== undefined);
  const unsavedCount = unsaved.length + unnamed.length;

  // What is typed stays on the phone until it is saved, and goes once the count can no longer be changed.
  const draftName = `stock-count:${id}`;
  const drafts = useFormDraft<Typed>({ key: isOpen && canCount ? draftKey(draftName, user) : null, value: typed, isEmpty: isNothing, restore: (kept) => setTyped({ ...NOTHING, ...kept }) });
  const isOver = count !== undefined && !isOpen;
  useDropDraft(draftName, isOver);
  // This page stays below the review: a recount starts without what was left typed in the count before.
  useEffect(() => {
    if (!isOver) return;
    setTyped(NOTHING);
    setProblems({});
  }, [isOver]);
  const question = leaveQuestion({ isTyped: isOpen && canCount && unsavedCount > 0, stage: 'open', keepsDraft: true, keepsSent: false });
  useLeaveGuard(question, () => askToLeave(question, drafts.clear));
  const discard = () => void confirmAction(DISCARD_DRAFT).then(async (isSure) => {
    if (!isSure) return;
    await drafts.clear();
    setTyped(NOTHING);
    setProblems({});
  });

  function typeIn(item: StocktakeItem, text: string) {
    setTyped((now) => ({ ...now, quantities: { ...now.quantities, [item.id]: text } }));
    setProblems((now) => without(now, item.id));
  }
  const forget = (itemId: string) => setTyped((now) => ({ ...now, quantities: without(now.quantities, itemId) }));
  const mark = (itemId: string, problem: string) => setProblems((now) => ({ ...now, [itemId]: problem }));
  async function whileSaving(itemId: string, work: () => Promise<boolean>): Promise<boolean> {
    setSaving((now) => new Set([...now, itemId]));
    try {
      return await work();
    } finally {
      setSaving((now) => new Set([...now].filter((one) => one !== itemId)));
    }
  }

  /** Starts the count without the products that another count holds. */
  async function leaveOutClashes(): Promise<boolean> {
    setStarting(true);
    setNotice(null);
    try {
      await startWithoutClashes(id);
      // They are gone from the count: it is read again.
      await rereadRecord(queryClient, stockCountKeys.detail(id), () => readStocktake(id));
      showToast('Those products were left out of this count');
      return true;
    } catch (error) {
      setNotice(`Could not start counting. ${describeError(error).message}`);
      return false;
    } finally {
      setStarting(false);
    }
  }
  /** Another count holds some of these products. Nothing was saved, and the person decides. */
  async function askAboutClashes(item: StocktakeItem, quantity: number, clashes: CountClash[], message: string): Promise<void> {
    setScanning(false);
    const isSure = await confirmAction({ title: 'Being counted elsewhere', message: `${message} You can leave those products out of this count and carry on with the rest.`, confirmLabel: 'Leave them out', cancelLabel: 'Not now' });
    if (!isSure || !(await leaveOutClashes()) || clashes.some(({ productId }) => productId === item.productId)) return;
    await saveQuantity(item, quantity);
  }

  function saveQuantity(item: StocktakeItem, quantity: number): Promise<boolean> {
    return whileSaving(item.id, async () => {
      try {
        await saveLine(item.id, { countedQty: quantity });
        forget(item.id);
        setProblems((now) => without(now, item.id));
        return true;
      } catch (error) {
        const { message } = describeError(error);
        const clashes = clashesFromError((error as { response?: { data?: unknown } }).response?.data);
        // What was scanned stays on the line, to be saved once more.
        setTyped((now) => ({ ...now, quantities: { ...now.quantities, [item.id]: String(quantity) } }));
        if (clashes) void askAboutClashes(item, quantity, clashes, message);
        else mark(item.id, `Not saved. ${message}`);
        return false;
      }
    });
  }
  async function saveTyped(item: StocktakeItem): Promise<boolean> {
    const text = typed.quantities[item.id] ?? '';
    const problem = quantityProblem(text, item);
    if (problem) {
      mark(item.id, problem);
      return false;
    }
    const quantity = quantityToSave(text, item);
    if (quantity !== null) return saveQuantity(item, quantity);
    // It is the number that is saved already: saving it again would only take a new system figure.
    forget(item.id);
    return true;
  }
  const saveSerials = (item: StocktakeItem, serialNumbers: string[]) => whileSaving(item.id, async () => {
    try {
      await saveLine(item.id, { serialNumbers });
      setTyped((now) => ({ ...now, serials: without(now.serials, item.id) }));
      return true;
    } catch (error) {
      mark(item.id, `The serials were not saved. ${describeError(error).message}`);
      return false;
    }
  });

  const [isScanning, setScanning] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const saidTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function say(message: string, tone: Said['tone']) {
    if (saidTimer.current) clearTimeout(saidTimer.current);
    setSaid({ message, tone });
    saidTimer.current = setTimeout(() => setSaid(null), SAID_MS);
  }
  /** Adds to the count of a product, or answers why it cannot. */
  async function countOn(product: Scanned, quantity: number): Promise<{ next: number | null; problem: string | null }> {
    const item = items.find(({ productId }) => productId === product.id);
    if (!count || !item) return { next: null, problem: `${product.productCode} is not part of this count` };
    if (!canEditLine(count, item)) return { next: null, problem: `${item.productCode} was not sent back for a recount` };
    const next = addQuantity(countedSoFar(item, typed.quantities[item.id]), quantity);
    return (await saveQuantity(item, next)) ? { next, problem: null } : { next: null, problem: `${item.productCode}: not saved` };
  }
  const unknown = useUnknownCode({
    shopId: count?.shopId ?? '',
    where: 'count',
    onResolved: (product, by) => {
      // The lines are made when the count is.
      if (by === 'new') return showToast(`${product.productCode} is not part of this count. Count it next time, or receive it.`, 'info', 5000);
      void countOn(product, 1).then(({ next, problem }) => showToast(problem ?? `${product.productCode}: ${next}`, problem ? 'error' : 'success', 4000));
    },
  });
  /** Each scan adds one to that product's count, or the pieces in a scanned pack. */
  async function onScanned(code: string): Promise<boolean> {
    try {
      const result = await scanForDocument(code, count?.shopId, { phoneFirst: true });
      if (result.kind === 'unknown') {
        setScanning(false);
        unknown.offer(result.barcode, result.policy);
      } else if (result.kind === 'refused' || result.kind === 'not-here') say(result.message, 'error');
      else if (result.kind === 'add') {
        const { next, problem } = await countOn(result.product, result.quantity);
        say(problem ?? `✓ ${result.product.productCode}: ${next}${result.pack ? ` (${result.pack})` : ''}`, problem ? 'error' : 'success');
      }
    } catch (error) {
      say(describeError(error, 'Could not look up the barcode.').message, 'error');
    }
    // It stays open for the next one.
    return false;
  }

  async function goToReview() {
    if (unsavedCount > 0) {
      const many = unsavedCount === 1 ? '1 entry is' : `${unsavedCount} entries are`;
      const chosen = await chooseAction({
        title: `${many} not saved`,
        message: 'What is typed is no part of the count until it is saved.',
        icon: 'clipboard-outline',
        choices: [{ value: 'save', label: 'Save and go on' }, { value: 'go', label: 'Go on without' }, { value: 'stay', label: 'Stay here' }],
      });
      if (chosen !== 'save' && chosen !== 'go') return;
      // One after the other. Of thousands of lines, the first one that is refused is then the one on the screen.
      if (chosen === 'save') {
        for (const item of unsaved) if (!(await saveTyped(item))) return setSearch(item.productCode);
        for (const item of unnamed) if (!(await saveSerials(item, typed.serials[item.id]))) return setSearch(item.productCode);
      }
    }
    router.push(`/stock-count/${id}/review` as Href);
  }

  if (count && (!isOpen || !canCount)) {
    return (
      <PermissionGate permission={['shop:read', 'stock:read']}>
        <Screen style={styles.notice}>
          <Words>{!isOpen ? 'This count has been submitted, so it can no longer be changed here.' : isApprover ? 'You approve this count, so you cannot count it.' : isReadOnly ? 'Your plan has ended, so counting is off.' : 'Counting needs stock permissions.'}</Words>
          <Button label="Open review" onPress={() => router.replace(`/stock-count/${id}/review` as Href)} />
        </Screen>
      </PermissionGate>
    );
  }

  const clashes = count?.clashes ?? [];
  const isBusy = isStarting || !drafts.ready;
  return (
    <PermissionGate permission={['shop:read', 'stock:read']}>
      <RecordTop record={count ? { kind: 'stock-count', id, title: count.sessionNumber, what: 'this stock count' } : null} />
      <Screen
        resetKey={isScanning || unknown.isOpen}
        footer={
          count ? (
            <>
              {notice ? <Words>{notice}</Words> : null}
              {unsavedCount > 0 ? <Muted>{`${unsavedCount} typed and not saved yet.`}</Muted> : null}
              <Button label="Review and submit" onPress={() => void goToReview()} disabled={saving.size > 0 || isBusy} />
            </>
          ) : null
        }
      >
        <ListPage
          list={list}
          about="this stock count"
          part={search}
          windowSize={DRAWN_SCREENS}
          empty={{ icon: 'clipboard-outline', title: 'Nothing to count', message: 'This count has no products.' }}
          isFiltered={search !== ''}
          onShowAll={() => setSearch('')}
          header={count ? <CountHead count={count} isRecount={isRecount} clashes={clashes} isStarting={isStarting} onLeaveOut={() => void leaveOutClashes()} broughtBack={drafts.restored && drafts.savedAt !== null && !isNothing(typed) ? { savedAt: drafts.savedAt, discard } : null} /> : undefined}
          renderItem={(item) => (
            <CountLineCard
              item={item}
              shopId={count?.shopId ?? ''}
              typed={typed.quantities[item.id]}
              serials={typed.serials[item.id]}
              usesSerials={usesSerials}
              isSaving={saving.has(item.id)}
              problem={problems[item.id]}
              disabled={isBusy || saving.has(item.id)}
              onType={(text) => typeIn(item, text)}
              onSave={() => void saveTyped(item)}
              onSerials={(serials) => setTyped((now) => ({ ...now, serials: { ...now.serials, [item.id]: serials } }))}
              onSaveSerials={() => void saveSerials(item, typed.serials[item.id] ?? [])}
            />
          )}
        >
          <View style={styles.toolbar}>
            <SearchBar initial={search} placeholder="Find a product in this count…" onSearch={(text) => setSearch(text.trim())} style={styles.search} />
            <IconButton icon="barcode-outline" accessibilityLabel="Scan items to count" onPress={() => { setSaid(null); setScanning(true); }} />
          </View>
        </ListPage>
      </Screen>
      <BarcodeScanner visible={isScanning} continuous title="Scan items to count" statusMessage={said?.message} statusTone={said?.tone} onClose={() => setScanning(false)} onScanned={onScanned} />
      {unknown.sheet}
    </PermissionGate>
  );
}

/** What is being counted, how far it is, and what there is to know before. */
function CountHead({ count, isRecount, clashes, isStarting, onLeaveOut, broughtBack }: {
  count: Stocktake;
  isRecount: boolean;
  clashes: CountClash[];
  isStarting: boolean;
  onLeaveOut: () => void;
  broughtBack: { savedAt: number; discard: () => void } | null;
}) {
  const { counted, total, uncounted } = countProgress(count);
  const toRecount = count.items.filter((item) => item.recountRequired && !item.counted).length;
  const left = isRecount ? toRecount : uncounted;
  return (
    <View style={styles.head}>
      {broughtBack ? <BroughtBack {...broughtBack} /> : null}
      <Words tone="strong">{`${count.sessionNumber} · ${countTitle(count)}`}</Words>
      <Statuses statuses={[{ label: isRecount ? `${toRecount} to recount` : `${counted}/${total} counted`, tone: left === 0 ? 'success' : 'warning' }]} />
      <Muted>Count what is on the shelf: the system quantity stays hidden.</Muted>
      {isRecount ? (
        <Section title="Recount required" warning>
          {count.rejectionReason ? <Words>{count.rejectionReason}</Words> : null}
          <Words tone="muted">Count again only the products below. The others keep the figures you gave.</Words>
        </Section>
      ) : null}
      {clashes.length > 0 ? (
        <Section title="Being counted elsewhere" warning>
          <Words>{`${clashes.length} product${clashes.length === 1 ? ' is' : 's are'} already in another count (${clashSummary(clashes)}). Leave them out to start counting the rest.`}</Words>
          <Button label="Leave them out and start" variant="secondary" size="sm" loading={isStarting} onPress={onLeaveOut} />
        </Section>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { gap: spacing.md },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  search: { flex: 1, marginBottom: 0 },
  head: { gap: spacing.sm, marginBottom: spacing.sm },
});
