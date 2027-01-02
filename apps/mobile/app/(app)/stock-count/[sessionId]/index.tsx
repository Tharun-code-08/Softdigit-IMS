import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { chooseAction, confirmAction } from '@/components/ConfirmSheet';
import { CountedLineCard, type LineActions } from '@/components/CountedLineCard';
import { CountNotes } from '@/components/CountNotes';
import { CountToStart } from '@/components/CountToStart';
import { CountWithSave } from '@/components/CountWithSave';
import { FilterChips } from '@/components/FilterChips';
import { BroughtBack } from '@/components/kit/BroughtBack';
import { ListPage } from '@/components/kit/ListPage';
import { Section, Statuses, Words } from '@/components/kit/Parts';
import { RecordTop } from '@/components/kit/RecordTop';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PermissionGate } from '@/components/PermissionGate';
import { ProblemText } from '@/components/ProblemText';
import { ScannedLine } from '@/components/ScannedLine';
import { SearchBar } from '@/components/SearchBar';
import { showToast } from '@/components/Toast';
import { Button, Muted, Screen } from '@/components/ui';
import { useCountSheet } from '@/hooks/use-count-sheet';
import { useDropDraft, useFormDraft } from '@/hooks/use-form-draft';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useScanLines, type Said } from '@/hooks/use-scan-lines';
import { useSerialsOn } from '@/hooks/use-serials';
import { useWholeList } from '@/hooks/use-whole-list';
import { BROKEN_WORDS, TOO_LARGE_WORDS, waitingWords, type CountEntry, type Entered } from '@/lib/count-sheet';
import { countSheets } from '@/lib/count-store';
import { draftKey } from '@/lib/form-draft';
import { DISCARD_DRAFT } from '@/lib/kit/kept-form';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { useIsOnline } from '@/lib/network';
import { hasAnyPermission } from '@/lib/permissions';
import { addQuantity } from '@/lib/scan-add';
import { enterOnCount, entryOf } from '@/lib/send-counts';
import { serverCan } from '@/lib/server-can';
import {
  canEditLine, countedSoFar, countingOrder, countProgress, countTitle, inRecount, isCountable, isNotStarted, isTooMuch, lacksSerials, nameIn, quantityProblem, quantityToSave, type Stocktake, type StocktakeItem,
} from '@/lib/stock-count';
import { asOf } from '@/lib/work-copy';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

/** What is typed and does not count yet, by the id of the line. Kept as a draft, also by earlier versions of the app, which had no notes. */
type Typed = { quantities: Record<string, string>; serials: Record<string, string[]>; notes: Record<string, string> };
const NOTHING: Typed = { quantities: {}, serials: {}, notes: {} };
const idsIn = ({ quantities, serials, notes }: Typed): string[] => [...new Set([...Object.keys(quantities), ...Object.keys(serials), ...Object.keys(notes)])];
const isNothing = (typed: Typed): boolean => idsIn({ ...NOTHING, ...typed }).length === 0;
const without = <T,>(all: Record<string, T>, id: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
const idOf = ({ id }: StocktakeItem) => id;
/** A full count has thousands of lines, and each letter that is typed draws those on the page anew. */
const DRAWN_SCREENS = 7;
const NO_LINES: StocktakeItem[] = [];
/** Of a line whose number does not stand: whatever is typed is another one. */
const UNCOUNTED = { counted: false, countedQty: 0 };
const NOT_WRITTEN = 'This phone has no room to keep what you count. It is sent while the app is open, and lost if the app is closed before. Free some space.';
type Part = 'left' | 'all' | 'serials';

/** Counting a stock count. What an older server can take is another page. */
export default function StockCountScreen() {
  const { sessionId: id = '' } = useLocalSearchParams<{ sessionId: string }>();
  const settings = useMobileConfig({ passive: true }).data;
  if (!settings) return <Screen><ListSkeleton /></Screen>;
  return serverCan(settings, 'count-lines') ? <CountPage key={id} id={id} /> : <CountWithSave key={id} id={id} />;
}

/**
 * It is blind: the system quantity and any difference are never shown while counting, so the number typed is what is on the shelf. A number counts when the person leaves its
 * field, or scans. It stands on the phone first and is sent from there, so all of this goes on without a signal, and after the app was closed.
 */
function CountPage({ id }: { id: string }) {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const isOnline = useIsOnline();
  const usesSerials = useSerialsOn();
  const { known, count, entry, isReady, isBroken, isStuck, savedAt, isTooLarge, reading } = useCountSheet(id);
  const isApprover = count !== undefined && count.approvalAssigneeId === user?.id;
  const canCount = !isReadOnly && !isApprover && hasAnyPermission(user, 'shop:write', 'stock_count:write');
  const isOpen = count !== undefined && isCountable(count.status);
  const isToStart = count !== undefined && isNotStarted(count.status);

  const [typed, setTyped] = useState<Typed>(NOTHING);
  /** Lines whose draft was brought back. Nobody knows when it was counted, so it counts only once the person has been in the field. */
  const [brought, setBrought] = useState<ReadonlySet<string>>(new Set());
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [part, setPart] = useState<{ value: Part; turn: number }>({ value: 'all', turn: 0 });
  /** The line that was scanned last. */
  const [last, setLast] = useState('');

  // As they are right now, for scans and taps that arrive between two renders.
  const typedNow = useRef(typed);
  const knownNow = useRef(known);
  /** Letters that count already and still stand in their field (`settle`): leaving it does not count them once more, over what somebody else has counted since. */
  const counted = useRef(new Map<string, string>());
  knownNow.current = known;
  function write(next: Typed): void {
    typedNow.current = next;
    setTyped(next);
  }
  /** A line as the server has it, as the person sees it, and what waits for it. */
  function lineNow(itemId: string) {
    const beneath = knownNow.current?.items.find((item) => item.id === itemId);
    if (!beneath || !knownNow.current) return null;
    const number = entryOf(id)?.numbers.find((one) => one.itemId === itemId);
    const waiting = number?.state === 'waiting' ? number : undefined;
    const shown = waiting?.quantity === undefined ? beneath : { ...beneath, counted: true, countedQty: waiting.quantity };
    const stands = !number || number.state === 'waiting' || number.state === 'older';
    // A scan goes on from the number in the field. What has to be counted again starts at nothing.
    const scannedOn = stands || number.state === 'twice' ? shown : number.state === 'refused' ? { counted: true, countedQty: number.quantity ?? 0 } : UNCOUNTED;
    return { count: knownNow.current, beneath, compared: stands ? shown : UNCOUNTED, scannedOn, notes: waiting?.notes ?? beneath.notes ?? '' };
  }

  const items = count?.items ?? NO_LINES;
  const isRecount = useMemo(() => inRecount(items), [items]);
  // In a recount only the lines sent back are shown: those are the only ones that can change.
  const open = useMemo(() => (isRecount ? items.filter(({ recountRequired }) => recountRequired) : items), [items, isRecount]);
  const lacking = useMemo(() => (usesSerials ? open.filter(lacksSerials) : []), [open, usesSerials]);

  // The order stays while somebody counts, or the next line would go from under their finger as they leave the one before.
  const openNow = useRef({ open, lacking });
  openNow.current = { open, lacking };
  const openIds = useMemo(() => open.map(idOf).join(), [open]);
  const order = useMemo(() => {
    const { open: lines, lacking: toName } = openNow.current;
    const chosen = part.value === 'left' ? lines.filter(({ counted }) => !counted) : part.value === 'serials' ? toName : lines;
    // With nothing left all of them are shown: the head of the list has more to say.
    return countingOrder(chosen.length > 0 ? chosen : lines, search).map(idOf);
    // `openIds`: other products are in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openIds, part, search]);
  const byId = useMemo(() => new Map(open.map((item) => [item.id, item])), [open]);
  const rows = useMemo(() => order.flatMap((itemId) => byId.get(itemId) ?? []), [order, byId]);
  const list = useWholeList(reading, rows, idOf);
  const numberOf = useMemo(() => new Map((entry?.numbers ?? []).map((number) => [number.itemId, number])), [entry]);

  // What is typed stays on the phone until it counts, and goes once the count can no longer be changed. What counts already is no draft (lib/send-counts).
  const draftName = `stock-count:${id}`;
  const drafts = useFormDraft<Typed>({
    key: isOpen && canCount ? draftKey(draftName, user) : null,
    value: typed,
    isEmpty: isNothing,
    restore: (kept) => {
      const all = { ...NOTHING, ...kept };
      write(all);
      setBrought(new Set(idsIn(all)));
    },
  });
  const isOver = count !== undefined && !isOpen;
  useDropDraft(draftName, isOver);
  // This page stays below the review: a recount starts without what was left typed in the count before.
  useEffect(() => {
    if (!isOver) return;
    typedNow.current = NOTHING;
    setTyped(NOTHING);
    setBrought(new Set());
    setProblems({});
  }, [isOver]);

  const forget = (kind: keyof Typed, itemId: string) => {
    counted.current.delete(`${kind}:${itemId}`);
    write({ ...typedNow.current, [kind]: without(typedNow.current[kind] as Record<string, unknown>, itemId) } as Typed);
  };
  const mark = (itemId: string, problem: string) => setProblems((now) => ({ ...now, [itemId]: problem }));
  const unmark = (itemId: string) => setProblems((now) => (itemId in now ? without(now, itemId) : now));
  const isTheirs = (itemId: string) => setBrought((now) => (now.has(itemId) ? new Set([...now].filter((one) => one !== itemId)) : now));

  function enter(itemId: string, entered: Entered): void {
    const line = lineNow(itemId);
    if (!line) return;
    unmark(itemId);
    enterOnCount(line.count, line.beneath, entered).catch(() => showToast(NOT_WRITTEN, 'error', 6000));
  }
  /**
   * What is typed on a line counts from now on. False, with the words on the line: it is no number. `isHalfTyped`: they may go on typing, so the letters stay as they
   * are. With "1" in the place of "1." the next digit would make 15 of 1.5, and an emptied field would have the number before in it again.
   */
  function settle(itemId: string, isHalfTyped = false): boolean {
    const line = lineNow(itemId);
    const text = typedNow.current.quantities[itemId];
    const note = typedNow.current.notes[itemId];
    if (!line) {
      // It is in the count no more.
      if (knownNow.current) (['quantities', 'serials', 'notes'] as const).forEach((kind) => forget(kind, itemId));
      return true;
    }
    if (note !== undefined) {
      const isCounted = counted.current.get(`notes:${itemId}`) === note;
      if (isHalfTyped && note !== note.trim()) counted.current.set(`notes:${itemId}`, note);
      else forget('notes', itemId);
      if (!isCounted && note.trim() !== line.notes) enter(itemId, { notes: note.trim() });
    }
    if (text === undefined) return true;
    if (counted.current.get(`quantities:${itemId}`) === text) {
      if (!isHalfTyped) forget('quantities', itemId);
      return true;
    }
    // An emptied field leaves the line as it was.
    const problem = text.trim() === '' ? null : quantityProblem(text, line.compared);
    if (problem) {
      mark(itemId, problem);
      return false;
    }
    const quantity = quantityToSave(text, line.compared);
    if (isHalfTyped && text !== String(quantity ?? line.compared.countedQty)) counted.current.set(`quantities:${itemId}`, text);
    else forget('quantities', itemId);
    unmark(itemId);
    isTheirs(itemId);
    if (quantity !== null) enter(itemId, { quantity });
    return true;
  }
  /** All that somebody has typed just now: a line that has left the screen does not say that they have left it. */
  const settleAll = (but = '', isHalfTyped = false) => idsIn(typedNow.current).forEach((itemId) => (itemId === but || brought.has(itemId) ? undefined : settle(itemId, isHalfTyped)));

  const latest = useRef({ settleAll, actions: {} as LineActions });
  latest.current = {
    settleAll,
    actions: {
      onType: (itemId, text) => {
        counted.current.delete(`quantities:${itemId}`);
        write({ ...typedNow.current, quantities: { ...typedNow.current.quantities, [itemId]: text } });
        isTheirs(itemId);
        unmark(itemId);
      },
      onNote: (itemId, text) => {
        counted.current.delete(`notes:${itemId}`);
        write({ ...typedNow.current, notes: { ...typedNow.current.notes, [itemId]: text } });
      },
      onFocus: (itemId) => settleAll(itemId),
      onLeave: (itemId) => void settle(itemId),
      onSerials: (itemId, serials) => {
        forget('serials', itemId);
        enter(itemId, { serials });
      },
    },
  };
  const actions = useMemo<LineActions>(() => ({
    onType: (...given) => latest.current.actions.onType(...given),
    onNote: (...given) => latest.current.actions.onNote(...given),
    onFocus: (...given) => latest.current.actions.onFocus(...given),
    onLeave: (...given) => latest.current.actions.onLeave(...given),
    onSerials: (...given) => latest.current.actions.onSerials(...given),
  }), []);
  // The phone rings: what is in the field counts, and what is typed after that takes its place.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') return;
      latest.current.settleAll('', true);
      countSheets.flush();
    });
    return () => subscription.remove();
  }, []);

  const isCounting = isOpen && canCount && !isToStart;
  const question = leaveQuestion({ isTyped: isCounting && !isNothing(typed), stage: 'open', keepsDraft: true, keepsSent: false });
  useLeaveGuard(question, async () => {
    settleAll();
    if (!isNothing(typedNow.current)) return askToLeave(question, drafts.clear);
    await drafts.clear();
    return true;
  });
  const discard = () => void confirmAction(DISCARD_DRAFT).then(async (isSure) => {
    if (!isSure) return;
    await drafts.clear();
    write(NOTHING);
    setBrought(new Set());
    setProblems({});
  });

  /** Each scan adds one to that product's number, or the pieces in a scanned pack. */
  function countOn({ id: productId, productCode }: { id: string; productCode: string }, quantity: number, words: string): Said {
    const item = knownNow.current?.items.find((one) => one.productId === productId);
    const line = item && lineNow(item.id);
    if (!line) return { message: `${productCode} is not part of this count`, tone: 'error', stays: true };
    if (!canEditLine(line.count, line.beneath)) return { message: `${productCode} was not sent back for a recount`, tone: 'error', stays: true };
    const { id: itemId } = line.beneath;
    const next = addQuantity(countedSoFar(line.scannedOn, typedNow.current.quantities[itemId]), quantity);
    if (isTooMuch(next)) return { message: `${productCode}: this is more than a count can take`, tone: 'error', stays: true };
    // The scanner opens over a field without leaving it: what was typed there is from before this scan.
    settleAll(itemId);
    forget('quantities', itemId);
    isTheirs(itemId);
    setLast(itemId);
    enter(itemId, { quantity: next });
    return { message: `✓ ${words}. Now ${next}.`, tone: 'success' };
  }
  function panel(onTyping: (isTyping: boolean) => void): ReactNode {
    const item = byId.get(last);
    // Another one for each line, or the digits that are typed would go on into the product that was scanned meanwhile.
    return item ? <OverCamera key={item.id} item={item} typed={typed.quantities[item.id]} actions={actions} onTyping={onTyping} /> : null;
  }
  const scan = useScanLines({ shopId: count?.shopId ?? '', where: 'count', title: 'Scan items to count', label: 'Scan items', onAdd: countOn, panel });

  const isBusy = !drafts.ready || !isReady;
  const left = idsIn(typed).filter((itemId) => brought.has(itemId) || problems[itemId] !== undefined);
  async function goToReview() {
    settleAll();
    const stays = idsIn(typedNow.current);
    if (stays.length > 0) {
      const chosen = await chooseAction({
        title: stays.length === 1 ? '1 item is typed and does not count yet' : `${stays.length} items are typed and do not count yet`,
        message: 'They were typed before, or are no number.',
        icon: 'clipboard-outline',
        choices: [{ value: 'count', label: 'Count them and go on' }, { value: 'go', label: 'Go on without' }, { value: 'stay', label: 'Stay here' }],
      });
      if (chosen !== 'count' && chosen !== 'go') return;
      if (chosen === 'count') {
        for (const itemId of stays) {
          const serials = typedNow.current.serials[itemId];
          if (!settle(itemId)) return setSearch(byId.get(itemId)?.productCode ?? '');
          if (serials !== undefined) actions.onSerials(itemId, serials);
        }
      }
    }
    router.push(`/stock-count/${id}/review` as Href);
  }

  const shopId = count?.shopId ?? '';
  const isHeldUp = !isOnline || isStuck;
  const renderItem = useCallback((item: StocktakeItem) => (
    <CountedLineCard
      item={item}
      number={numberOf.get(item.id)}
      by={known && item.countedById && item.countedById !== user?.id ? nameIn(known, item.countedById) : undefined}
      shopId={shopId}
      typed={typed.quantities[item.id]}
      note={typed.notes[item.id]}
      serials={typed.serials[item.id]}
      usesSerials={usesSerials}
      isHeldUp={isHeldUp}
      problem={problems[item.id]}
      disabled={isBusy}
      actions={actions}
    />
  ), [numberOf, known, user?.id, shopId, typed, usesSerials, isHeldUp, problems, isBusy, actions]);

  const top = <RecordTop record={count ? { kind: 'stock-count', id, title: count.sessionNumber, what: 'this stock count' } : null} />;
  if (count && isOpen && isToStart) {
    return (
      <PermissionGate permission={['shop:read', 'stock:read']}>
        {top}
        <Screen><CountToStart count={count} canCount={canCount} kept={idsIn(typed).length} /></Screen>
      </PermissionGate>
    );
  }
  if (count && (!isOpen || !canCount)) {
    return (
      <PermissionGate permission={['shop:read', 'stock:read']}>
        {top}
        <Screen>
          <ScrollView contentContainerStyle={styles.notice}>
            <CountNotes entry={entry} />
            <Words>{!isOpen ? 'This count has been submitted, so it can no longer be changed here.' : isApprover ? 'You approve this count, so you cannot count it.' : isReadOnly ? 'Your plan has ended, so counting is off.' : 'Your role can’t count stock.'}</Words>
            <Button label="Open review" onPress={() => router.replace(`/stock-count/${id}/review` as Href)} />
          </ScrollView>
        </Screen>
      </PermissionGate>
    );
  }

  const waiting = (entry?.numbers ?? []).filter(({ state }) => state === 'waiting').length;
  const signal = isOnline ? '' : 'No signal. ';
  const chips: { value: Part; label: string }[] = [
    { value: 'all', label: 'All items' },
    { value: 'left', label: 'Not counted' },
    ...(lacking.length > 0 || part.value === 'serials' ? [{ value: 'serials' as const, label: `Serials needed ${lacking.length}` }] : []),
  ];
  const isShownWhole = part.value !== 'all' && (part.value === 'left' ? open.every(({ counted }) => counted) : lacking.length === 0);
  return (
    <PermissionGate permission={['shop:read', 'stock:read']}>
      {top}
      <Screen
        resetKey={count}
        footer={
          count ? (
            <>
              {isBroken ? <Muted>{BROKEN_WORDS}</Muted> : null}
              {left.length > 0 ? <Muted>{`${left.length} typed and not counted yet.`}</Muted> : null}
              {waiting > 0 && isHeldUp ? <Muted>{`${signal}${waitingWords(waiting)}`}</Muted> : !isOnline ? <Muted>No signal. What you count is kept on this phone and sent later.</Muted> : null}
              <Button label="Review and submit" onPress={() => void goToReview()} disabled={isBusy} />
            </>
          ) : null
        }
      >
        <ListPage
          list={list}
          about="this stock count"
          part={`${part.value}:${part.turn}:${search}`}
          windowSize={DRAWN_SCREENS}
          empty={{ icon: 'clipboard-outline', title: 'Nothing to count', message: 'This count has no products.' }}
          isFiltered={search !== ''}
          onShowAll={() => setSearch('')}
          shown={isShownWhole && order.length === open.length ? 'Nothing is left here. All items are shown.' : undefined}
          header={count ? <CountHead count={count} isRecount={isRecount} entry={entry} savedAt={savedAt} isTooLarge={isTooLarge} broughtBack={drafts.restored && drafts.savedAt !== null && left.length > 0 ? { savedAt: drafts.savedAt, discard } : null} /> : undefined}
          renderItem={renderItem}
        >
          <View style={styles.tools}>
            <SearchBar initial={search} placeholder="Find a product in this count…" onSearch={(text) => setSearch(text.trim())} style={styles.search} />
            {isBusy ? null : scan.button}
            {scan.problem ? <ProblemText>{scan.problem}</ProblemText> : null}
          </View>
          <FilterChips options={chips} value={part.value} onChange={(value) => setPart(({ turn }) => ({ value: value as Part, turn: turn + 1 }))} />
        </ListPage>
      </Screen>
      {scan.scanner}
      {scan.sheet}
    </PermissionGate>
  );
}

/** The line that was scanned last, with its number: of many equal pieces one is scanned, and the number typed. */
function OverCamera({ item, typed, actions, onTyping }: { item: StocktakeItem; typed: string | undefined; actions: LineActions; onTyping: (isTyping: boolean) => void }) {
  const { id, description, productCode, uom, countedQty } = item;
  const isTyping = useRef(false);
  const tell = useCallback((now: boolean) => {
    const was = isTyping.current;
    isTyping.current = now;
    onTyping(now);
    if (was && !now) actions.onLeave(id);
  }, [onTyping, actions, id]);
  function change(text: string): void {
    // Plus and minus count at once, and nothing at all is a number too.
    actions.onType(id, text === '' && !isTyping.current ? '0' : text);
    if (!isTyping.current) actions.onLeave(id);
  }
  return <ScannedLine label={description || productCode} count={`Counted ${countedQty} ${uom}`.trim()} quantity={typed ?? String(countedQty)} fieldLabel={`Counted quantity of ${productCode}`} onChange={change} onTyping={tell} />;
}

/** What is being counted, how far it is, and what there is to know before. */
function CountHead({ count, isRecount, entry, savedAt, isTooLarge, broughtBack }: {
  count: Stocktake;
  isRecount: boolean;
  entry: CountEntry | undefined;
  /** When the count on the phone was read, while there is no answer. */
  savedAt: number | null;
  isTooLarge: boolean;
  broughtBack: { savedAt: number; discard: () => void } | null;
}) {
  const { counted, total, uncounted } = countProgress(count);
  const toRecount = count.items.filter((item) => item.recountRequired && !item.counted).length;
  const left = isRecount ? toRecount : uncounted;
  return (
    <View style={styles.head}>
      {broughtBack ? <BroughtBack {...broughtBack} /> : null}
      <Words tone="strong">{`${count.sessionNumber} · ${countTitle(count)}`}</Words>
      <Statuses statuses={[{ label: isRecount ? `${toRecount} to recount` : `${counted} of ${total} counted`, tone: left === 0 ? 'success' : 'warning' }, ...(savedAt === null ? [] : [{ label: 'On this phone', tone: 'info' as const }])]} />
      {savedAt === null ? null : <Muted>{`As of ${asOf(savedAt)}. What others have counted since is not in it.`}</Muted>}
      <Muted>Count what is on the shelf: the system quantity stays hidden. Goods that are picked and not billed yet can show false differences: recount those.</Muted>
      {isTooLarge ? <Words>{TOO_LARGE_WORDS}</Words> : null}
      <CountNotes entry={entry} />
      {isRecount ? (
        <Section title="Recount required" warning>
          {count.rejectionReason ? <Words>{count.rejectionReason}</Words> : null}
          <Words tone="muted">Count again only the products below. The others keep the figures you gave.</Words>
        </Section>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { gap: spacing.md, paddingBottom: spacing.xl },
  tools: { gap: spacing.sm, marginBottom: spacing.sm },
  search: { marginBottom: 0 },
  head: { gap: spacing.sm, marginBottom: spacing.sm },
});
