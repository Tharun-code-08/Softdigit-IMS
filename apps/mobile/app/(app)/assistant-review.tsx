import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { DraftCard } from '@/components/assistant/DraftCard';
import { Chip } from '@/components/assistant/MissingFields';
import { PickerSheet, ProductMatch } from '@/components/assistant/ProductMatch';
import { PhotoViewer } from '@/components/assistant/ReadingPhotos';
import { EditBox, ReviewLine, type OnDirty } from '@/components/assistant/ReviewLine';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { confirmAction } from '@/components/ConfirmSheet';
import { CustomerPicker } from '@/components/CustomerPicker';
import { DateField } from '@/components/DateField';
import { ErrorState } from '@/components/ErrorState';
import { HeadedList } from '@/components/kit/HeadedList';
import { ListSkeleton } from '@/components/ListSkeleton';
import { SelectField } from '@/components/SelectField';
import { SupplierPicker } from '@/components/SupplierPicker';
import { showToast } from '@/components/Toast';
import { Button, Card, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { NotOnThisPhone } from '@/components/Unavailable';
import { assistantKeys, useAssistantChat, useEditList } from '@/hooks/use-assistant';
import { scanForDocument } from '@/hooks/use-barcodes';
import { useLeaveGuard } from '@/hooks/use-leave-guard';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { useWholeList } from '@/hooks/use-whole-list';
import { getApiErrorMessage } from '@/lib/api-error';
import { shownDraft, type AssistantDraft } from '@/lib/assistant';
import { draftName } from '@/lib/assistant-draft';
import { REVIEW_WORDS } from '@/lib/assistant-words';
import { readingPages } from '@/lib/chat-photos';
import { DISCARD_QUESTION } from '@/lib/kit/leave-rules';
import { headBlockers, listWideEdits, reviewShape, type DraftLine, type DraftView } from '@/lib/list-draft';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useAssistantStore } from '@/store/assistantStore';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

const SHOWN_BLOCKERS = 5;

function toChat() {
  if (router.canGoBack()) router.back();
  else router.replace('/assistant' as Href);
}

const NO_BOXES: ReadonlySet<string> = new Set<string>();
/** Notes whether a box is among these. */
const note = (setBoxes: Dispatch<SetStateAction<ReadonlySet<string>>>, id: string, isIn: boolean) =>
  setBoxes((held) => {
    if (held.has(id) === isIn) return held;
    const next = new Set(held);
    if (isIn) next.add(id);
    else next.delete(id);
    return next;
  });

/** The line-by-line check of one list draft. Every change is sent to the server, which matches and totals it again. */
function Review({ chatId, draft, view }: { chatId: string; draft: AssistantDraft; view: DraftView }) {
  const online = useIsOnline();
  const user = useAuthStore((s) => s.user);
  const companyId = useAuthStore((s) => s.user?.companyId ?? null);
  const chat = useAssistantChat(chatId, true);
  const lines = useWholeList<DraftLine>(chat, view.lines, ({ index }) => String(index));
  const { edit, saving } = useEditList(chatId, draft.id);
  const [dirty, setDirty] = useState(NO_BOXES);
  const [lost, setLost] = useState(NO_BOXES);
  const [picking, setPicking] = useState<DraftLine | null>(null);
  const [scanning, setScanning] = useState<DraftLine | null>(null);
  const [scanProblem, setScanProblem] = useState<string | null>(null);
  const [party, setParty] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);

  const onDirty = useCallback<OnDirty>((id, changed, isLost) => {
    note(setDirty, id, changed);
    note(setLost, id, isLost);
  }, []);
  // A box saves what is typed in it when the page goes, also when a tapped notification takes it away. What it cannot save is asked about.
  const letGo = useLeaveGuard(lost.size > 0 ? 'discard' : 'none', () => confirmAction(DISCARD_QUESTION));

  // Android's back button puts the keyboard away but leaves the cursor in the box: leaving the box is what saves it.
  useEffect(() => {
    const hidden = Keyboard.addListener('keyboardDidHide', () => TextInput.State.currentlyFocusedInput()?.blur());
    return () => hidden.remove();
  }, []);

  /** The draft is decided: nothing that is typed here counts any more. */
  function onOver() {
    letGo();
    toChat();
  }

  const shape = reviewShape(view.action);
  const mayAddProducts = hasPermission(user, 'product:write');
  const wide = listWideEdits(view, mayAddProducts);
  const pages = readingPages(chat.data?.messages.flatMap((m) => m.photos ?? []) ?? [], view.readingNumber ?? -1);
  const blockers = view.blockers;
  const head = headBlockers(view);
  const partyName = shape.party === 'customer' ? view.customer : view.supplier;
  const partyNew = shape.party === 'supplier' && view.supplierIsNew;
  const partyUnknown = !partyNew && !!partyName && (shape.party === 'customer' ? view.customerOnFile === false : view.supplierOnFile === false);

  async function onScanned(code: string): Promise<boolean> {
    const line = scanning;
    if (!line) return true;
    setScanProblem(null);
    try {
      const scan = await scanForDocument(code);
      if (scan.kind === 'repeat') return false;
      if (scan.kind === 'unknown') {
        setScanProblem(REVIEW_WORDS.unknownCode);
        return false;
      }
      // Only the product is matched here, so a pack whose size is not set still names it.
      if (scan.kind === 'refused' && scan.reason !== 'bad-pack') {
        setScanProblem(REVIEW_WORDS.notUsable);
        return false;
      }
      const product = scan.product;
      edit([{ op: 'use_product', line: line.index, productId: product.id, label: product.description }]);
      showToast(REVIEW_WORDS.scannedFor(product.description));
      return true;
    } catch (err) {
      setScanProblem(getApiErrorMessage(err, REVIEW_WORDS.editFailed));
      return false;
    }
  }

  const header = (
    <View style={styles.header}>
      <Text style={styles.heading} accessibilityRole="header">{`${draftName(draft.type)} #${draft.taskNumber}`}</Text>
      {blockers.length ? (
        <Card style={styles.blockers}>
          <Text style={styles.blockerTitle}>{REVIEW_WORDS.blockers}</Text>
          {[...head, ...blockers.filter((b) => b.line !== null).map((b) => b.text)].slice(0, SHOWN_BLOCKERS).map((text, i) => (
            <Text key={`${i}-${text}`} style={styles.blocker}>
              {text}
            </Text>
          ))}
          {blockers.length > SHOWN_BLOCKERS ? <Muted>{REVIEW_WORDS.moreBlockers(blockers.length - SHOWN_BLOCKERS)}</Muted> : null}
        </Card>
      ) : null}
      {shape.party ? (
        <Card style={styles.card}>
          <Muted>{shape.party === 'customer' ? REVIEW_WORDS.customer : REVIEW_WORDS.supplier}</Muted>
          <Text style={styles.value}>{partyName ?? '—'}</Text>
          {partyNew ? <Muted>{REVIEW_WORDS.partyNew}</Muted> : partyUnknown ? <Muted>{REVIEW_WORDS.partyUnknown}</Muted> : null}
          <Button label={REVIEW_WORDS.choose} size="sm" variant="secondary" fullWidth={false} disabled={!online} onPress={() => setParty(true)} />
        </Card>
      ) : null}
      {shape.hasDate ? (
        <DateField label={REVIEW_WORDS.date} value={view.date ?? ''} onChange={(value) => edit([{ op: 'header', field: 'date', value }])} />
      ) : null}
      {(view.asks ?? []).map((ask) =>
        ask.options.length ? (
          <SelectField
            key={ask.field}
            label={ask.label}
            title={ask.question}
            value={ask.chosen?.id ?? ''}
            options={ask.options.map((o) => ({ value: o.id, label: o.label }))}
            placeholder={ask.question}
            disabled={!online}
            onChange={(value) => edit([{ op: 'header', field: ask.field, value }])}
          />
        ) : (
          <Muted key={ask.field}>{ask.none}</Muted>
        ),
      )}
      {view.warehouse && !view.asks?.some((a) => a.field === 'warehouse') ? <Muted>{REVIEW_WORDS.warehouse(view.warehouse)}</Muted> : null}
      <EditBox
        id="remarks"
        label={REVIEW_WORDS.remarks}
        value={view.remarks ?? ''}
        allowEmpty
        online={online}
        saving={saving}
        make={(value) => ({ op: 'header', field: 'remarks', value })}
        onEdit={edit}
        onDirty={onDirty}
        wide
      />
      <View style={styles.wideButtons}>
        {shape.openingStock ? (
          <Chip label={REVIEW_WORDS.openingStock} selected={view.openingStock === true} disabled={!online} onPress={() => edit([{ op: 'record_opening_stock', value: view.openingStock !== true }])} />
        ) : null}
        {wide.addAll ? <Button label={REVIEW_WORDS.addAll} size="sm" variant="secondary" fullWidth={false} disabled={!online} onPress={() => edit([{ op: 'add_new_products' }])} /> : null}
        {wide.samePrice ? <Button label={REVIEW_WORDS.samePrice} size="sm" variant="secondary" fullWidth={false} disabled={!online} onPress={() => edit([{ op: 'selling_price_same_as_purchase' }])} /> : null}
      </View>
    </View>
  );

  const footer = (
    <View style={styles.footer}>
      {saving ? <Muted>{REVIEW_WORDS.saving}</Muted> : null}
      {dirty.size && !saving ? <Button label={REVIEW_WORDS.saveTyped} variant="secondary" onPress={() => Keyboard.dismiss()} /> : null}
      {pages.length ? <Button label={REVIEW_WORDS.seePhoto} variant="secondary" icon="image-outline" onPress={() => setViewing(0)} /> : null}
      <DraftCard draft={draft} chatId={chatId} disabled={!online || saving} listsOff={false} inReview unsaved={dirty.size > 0} onOver={onOver} />
    </View>
  );

  return (
    <KeyboardAvoider resetKey={!!picking || party || !!scanning || viewing !== null}>
      {/* A box saves what was typed when it goes: the head and the lines stay in place while the draft is read again. */}
      <HeadedList
        list={lines}
        about="this list"
        readAgain={assistantKeys.chat(companyId, chatId)}
        empty={{ icon: 'list-outline', message: REVIEW_WORDS.noLines }}
        head={header}
        foot={footer}
        renderItem={(line) => (
          <ReviewLine
            view={view}
            line={line}
            mayAddProducts={mayAddProducts}
            online={online}
            saving={saving}
            onEdit={edit}
            onDirty={onDirty}
            onPickProduct={setPicking}
            onScan={(scanned) => {
              setScanProblem(null);
              setScanning(scanned);
            }}
          />
        )}
      />
      <PickerSheet visible={!!picking} title={picking ? REVIEW_WORDS.pickTitle(picking.name) : ''} onClose={() => setPicking(null)}>
        {picking ? (
          <ProductMatch
            line={picking}
            onPick={(choice) => {
              edit([{ op: 'use_product', line: picking.index, productId: choice.id, label: choice.label }]);
              setPicking(null);
            }}
          />
        ) : null}
      </PickerSheet>
      <PickerSheet visible={party} title={shape.party === 'customer' ? REVIEW_WORDS.pickCustomer : REVIEW_WORDS.pickSupplier} onClose={() => setParty(false)}>
        {shape.party === 'customer' ? (
          <CustomerPicker
            shopId={view.shopId}
            onPick={(customer) => {
              edit([{ op: 'header', field: 'customer', value: customer.customerName }]);
              setParty(false);
            }}
          />
        ) : (
          <SupplierPicker
            excludeOneTime
            onPick={(supplier) => {
              edit([{ op: 'header', field: 'supplier', value: supplier.supplierName }]);
              setParty(false);
            }}
          />
        )}
      </PickerSheet>
      <BarcodeScanner
        visible={!!scanning}
        title={REVIEW_WORDS.scanTitle}
        onClose={() => setScanning(null)}
        onScanned={onScanned}
        statusMessage={scanProblem}
        statusTone="error"
      />
      <PhotoViewer pages={pages} start={viewing} onClose={() => setViewing(null)} />
    </KeyboardAvoider>
  );
}

function ReviewLoader({ chatId, draftId }: { chatId: string; draftId: string }) {
  const online = useIsOnline();
  const chat = useAssistantChat(chatId || null, !!chatId);
  const finished = useAssistantStore((s) => s.finished[chatId]);
  const draft = chat.data?.draft?.id === draftId ? shownDraft(chat.data.draft) : null;

  if (chatId && chat.isPending) return <ListSkeleton />;
  if (chat.isError && !chat.data) return <ErrorState message={getApiErrorMessage(chat.error, REVIEW_WORDS.loadFailed)} onRetry={() => void chat.refetch()} />;
  if (!draft?.list) {
    return (
      <View style={styles.gone}>
        <Text style={styles.value}>{finished?.reply ?? REVIEW_WORDS.gone}</Text>
        <Button label={REVIEW_WORDS.back} onPress={toChat} />
      </View>
    );
  }
  // Only a waiting draft can be changed: one being saved, or stopped part way, is shown with what can still be done.
  if (draft.status !== 'WAITING_APPROVAL') {
    return (
      <View style={styles.gone}>
        <DraftCard draft={draft} chatId={chatId} disabled={!online} listsOff={false} onOver={toChat} />
        <Button label={REVIEW_WORDS.back} variant="secondary" onPress={toChat} />
      </View>
    );
  }
  return <Review chatId={chatId} draft={draft} view={draft.list} />;
}

export default function AssistantReviewScreen() {
  const params = useLocalSearchParams<{ chatId?: string; draftId?: string }>();
  const off = usePhoneSwitchedOff('assistant');
  const listsOff = usePhoneSwitchedOff('assistant-lists');
  return (
    <>
      <Stack.Screen options={{ title: REVIEW_WORDS.title, headerShown: true, headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }} />
      {off ? (
        <NotOnThisPhone />
      ) : (
        <Screen style={styles.screen}>
          {listsOff ? (
            <View style={styles.gone}>
              <Text style={styles.value}>{REVIEW_WORDS.off}</Text>
              <Button label={REVIEW_WORDS.back} onPress={toChat} />
            </View>
          ) : (
            <ReviewLoader chatId={String(params.chatId ?? '')} draftId={String(params.draftId ?? '')} />
          )}
        </Screen>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  header: { gap: spacing.sm },
  heading: { color: colors.text, fontSize: typography.size.lg, fontWeight: typography.weight.semibold },
  blockers: { marginBottom: 0, gap: spacing.xs, borderColor: colors.danger },
  blockerTitle: { color: colors.danger, fontSize: typography.size.sm, fontWeight: typography.weight.semibold },
  blocker: { color: colors.text, fontSize: typography.size.sm },
  card: { marginBottom: 0, gap: spacing.xs },
  value: { color: colors.text, fontSize: typography.size.base },
  wideButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  footer: { gap: spacing.sm, marginTop: spacing.sm },
  gone: { gap: spacing.md },
});
