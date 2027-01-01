import { useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PermissionGate } from '@/components/PermissionGate';
import { SaveFooter } from '@/components/SaveFooter';
import { SerialLineButton } from '@/components/SerialLineButton';
import { ChoiceChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, ListRow, Muted, Screen, Subtitle } from '@/components/ui';
import { useCreateCustomerReturn, useReturnableBill, type CreateCustomerReturnPayload, type CustomerReturn } from '@/hooks/use-customer-returns';
import { useDebounce } from '@/hooks/use-debounce';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useInvoice, useInvoicesInfinite } from '@/hooks/use-master-data';
import { fetchProduct, productKeys } from '@/hooks/use-products';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useSerialsOn } from '@/hooks/use-serials';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  creditRows,
  emptyEntry,
  mayReturnWithoutBill,
  RETURN_CONDITIONS,
  returnableStatus,
  returnItems,
  type ReturnableLine,
  type ReturnEntries,
  type ReturnEntry,
  type ReturnPreview,
} from '@/lib/bill-return';
import { draftKey } from '@/lib/form-draft';
import { formatDate, formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { parseQuantity } from '@/lib/quantity';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

const WORDS = {
  chooseBill: 'Which bill were the goods sold on?',
  search: 'Bill number, customer or mobile',
  noBills: 'No bills found.',
  noBill: 'Take a return without a bill',
  reason: 'Why they come back (optional)',
  items: 'What comes back',
  nothingLeft: 'Nothing left to return on this line.',
  credit: 'Credit',
  noGst: 'No GST is reversed on this return.',
  save: 'Save draft',
  saved: 'Return saved as a draft. Post it to give the credit.',
  offline: 'You’re offline. What you typed is kept on this phone until you’re connected.',
  working: 'Working out the credit…',
  serialsChecking: 'Checking which items have serial numbers…',
  serialsFailed: 'Could not check which items have serial numbers.',
  again: 'Check again',
} as const;

/** A customer return starts from the bill the goods were sold on. */
export default function NewCustomerReturnScreen() {
  const { invoiceId = '' } = useLocalSearchParams<{ invoiceId?: string }>();
  return <PermissionGate permission="shop:write">{invoiceId ? <BillReturnForm key={invoiceId} invoiceId={invoiceId} /> : <ChooseBill />}</PermissionGate>;
}

function ChooseBill() {
  const user = useAuthStore((s) => s.user);
  const [search, setSearch] = useState('');
  const term = useDebounce(search, 350).trim();
  const query = useInvoicesInfinite({ search: term || undefined });
  const bills = useMemo(() => (query.data?.pages.flatMap((p) => p.items) ?? []).filter((b) => returnableStatus(b.status)), [query.data]);

  return (
    <Screen>
      <Subtitle>{WORDS.chooseBill}</Subtitle>
      <Input placeholder={WORDS.search} value={search} onChangeText={setSearch} autoCorrect={false} accessibilityLabel={WORDS.search} />
      {query.isLoading ? (
        <ListSkeleton />
      ) : query.isError && !query.data ? (
        <ErrorState message={getApiErrorMessage(query.error, 'Could not load the bills.')} onRetry={() => query.refetch()} />
      ) : (
        <FlatList
          data={bills}
          keyExtractor={(bill) => bill.id}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => void query.refetch()} />}
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
          }}
          onEndReachedThreshold={0.5}
          ListFooterComponent={<ListFooterLoader loading={query.isFetchingNextPage} />}
          ListEmptyComponent={<EmptyState icon="receipt-outline" message={WORDS.noBills} />}
          renderItem={({ item }) => (
            <ListRow
              title={`${item.invoiceNumber} · ${item.walkInName ?? item.customer?.customerName ?? 'Customer'}`}
              subtitle={`${formatDate(item.invoiceDate)} · ${formatMoney(item.totalValue, item.currency)}`}
              onPress={() => router.replace(`/returns/new?invoiceId=${item.id}` as Href)}
            />
          )}
        />
      )}
      {mayReturnWithoutBill(user) ? <Button label={WORDS.noBill} variant="ghost" onPress={() => router.push('/returns/without-bill' as Href)} /> : null}
    </Screen>
  );
}

type Shown = { entries: ReturnEntries; reason: string };
const freshForm = (): Shown => ({ entries: {}, reason: '' });

function BillReturnForm({ invoiceId }: { invoiceId: string }) {
  const user = useAuthStore((s) => s.user);
  const online = useIsOnline();
  const query = useReturnableBill(invoiceId);
  const bill = query.data;
  const currency = useInvoice(invoiceId).data?.currency;
  const [form, setForm] = useState<Shown>(freshForm);
  const create = useCreateCustomerReturn();
  const queryClient = useQueryClient();
  const serialsOn = useSerialsOn();

  // Which of the goods carry serial numbers: a draft can't be edited, so they are asked now.
  const goods = serialsOn && bill ? [...new Set(bill.lines.filter((l) => !l.isService && l.remaining > 0).map((l) => l.productId))] : [];
  const facts = useQueries({
    queries: goods.map((productId) => ({ queryKey: productKeys.detail(productId), queryFn: () => fetchProduct(productId), staleTime: 5 * 60_000 })),
  });
  const serialised = new Set(facts.flatMap((f) => (f.data?.isSerialised ? [f.data.id] : [])));
  const factsPending = facts.some((f) => f.isPending);
  const factsFailed = facts.some((f) => f.isError);

  const save = useSaveOnce<{ request: CreateCustomerReturnPayload; shown: Shown }, CustomerReturn>({
    form: `customer-return:${invoiceId}`,
    send: (body, key) => create.mutateAsync({ key, payload: body.request }),
    onSaved: async (saved, screenOpen) => {
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      await drafts.clear();
      setForm(freshForm());
      showToast(WORDS.saved);
      if (screenOpen()) router.replace(`/returns/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  const drafts = useFormDraft<Shown>({
    key: draftKey(`customer-return:${invoiceId}`, user),
    value: form,
    isEmpty: (f) => !f.reason.trim() && !Object.values(f.entries).some((e) => e.quantity.trim()),
    restore: setForm,
  });

  // A save from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (save.unknown) setForm(save.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  const chosen = bill ? returnItems(bill.lines, form.entries, serialised) : null;
  const request: CreateCustomerReturnPayload | null =
    bill && !bill.refusal && chosen?.items && !factsPending && !factsFailed
      ? {
          shopId: bill.shopId,
          customerId: bill.customerId,
          invoiceId,
          returnDate: localDateString(),
          reason: form.reason.trim() || undefined,
          items: chosen.items,
        }
      : null;
  const preview = useDocumentPreview<ReturnPreview>('/returns/customer/preview', request);
  const current = request !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const editable = !save.locked;

  const setEntry = (line: ReturnableLine, patch: Partial<ReturnEntry>) => {
    save.clearRefusal();
    setForm((f) => {
      const key = String(line.billLineNo);
      return { ...f, entries: { ...f.entries, [key]: { ...(f.entries[key] ?? emptyEntry()), ...patch } } };
    });
  };

  const problem = !online
    ? WORDS.offline
    : factsFailed
      ? WORDS.serialsFailed
      : factsPending
        ? WORDS.serialsChecking
        : chosen?.problem
          ? chosen.problem
          : preview.isError
            ? getApiErrorMessage(preview.error)
            : current && preview.data?.refusal
              ? preview.data.refusal
              : !current
                ? WORDS.working
                : null;

  if (query.isLoading) return <Screen><DetailSkeleton /></Screen>;
  if (!bill) return <Screen><ErrorState message={getApiErrorMessage(query.error, 'Could not load the bill.')} onRetry={() => query.refetch()} /></Screen>;
  // A held save is still settled on a bill that has since run out: its own draft counts as returned.
  if (bill.refusal && !save.unknown) return <Screen><EmptyState icon="return-down-back-outline" title={bill.invoiceNumber} message={bill.refusal} /></Screen>;

  const money = (value: number) => formatMoney(value, currency);
  const nameOf = (billLineNo: number | null, productId: string) =>
    (bill.lines.find((l) => l.billLineNo === billLineNo) ?? bill.lines.find((l) => l.productId === productId))?.description ?? 'Item';

  return (
    <Screen
      footer={
        <SaveFooter
          save={save}
          what="return"
          label={WORDS.save}
          onSave={() => request && void save.submit({ request, shown: form })}
          reason={problem}
          wrong={Boolean(preview.isError || (current && preview.data?.refusal))}
          disabled={!drafts.ready || !request}
          onStartOver={async () => {
            await drafts.clear();
            setForm(freshForm());
          }}
        />
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Card>
          <Text style={styles.name}>{bill.invoiceNumber}</Text>
          <Muted>{formatDate(bill.invoiceDate)}</Muted>
        </Card>
        {factsFailed ? <Button label={WORDS.again} variant="secondary" onPress={() => facts.forEach((f) => void (f.isError && f.refetch()))} /> : null}

        <Subtitle>{WORDS.items}</Subtitle>
        {bill.lines.map((line) => {
          const entry = form.entries[String(line.billLineNo)] ?? emptyEntry();
          const quantity = parseQuantity(entry.quantity);
          const coming = quantity > 0;
          return (
            <Card key={line.billLineNo}>
              <Text style={styles.name}>{line.productCode ? `${line.productCode} — ${line.description}` : line.description}</Text>
              <Muted>{`Sold ${line.sold} ${line.uom} · returned ${line.returned} · billed at ${money(line.netUnitPrice)} ${bill.pricesIncludeTax ? 'with GST' : 'before GST'}`}</Muted>
              {line.remaining <= 0 ? (
                <Muted>{WORDS.nothingLeft}</Muted>
              ) : (
                <View style={styles.row}>
                  <View style={styles.field}>
                    <Input
                      label={`Quantity (up to ${line.remaining})`}
                      keyboardType="decimal-pad"
                      value={entry.quantity}
                      editable={editable}
                      onChangeText={(value) => setEntry(line, { quantity: value })}
                      accessibilityLabel={`Quantity of ${line.description} coming back, up to ${line.remaining}`}
                    />
                  </View>
                  <View style={styles.field}>
                    <Input
                      label="Price each"
                      keyboardType="decimal-pad"
                      value={entry.price}
                      placeholder={line.netUnitPrice.toFixed(2)}
                      editable={editable}
                      onChangeText={(price) => setEntry(line, { price })}
                      accessibilityLabel={`Price each for ${line.description}; leave empty for what was billed`}
                    />
                  </View>
                </View>
              )}
              {coming && serialised.has(line.productId) && !line.isService ? (
                <SerialLineButton
                  label={line.description}
                  quantity={quantity}
                  mode="in"
                  productId={line.productId}
                  shopId={bill.shopId || undefined}
                  value={entry.serials}
                  disabled={!editable}
                  onChange={(serials) => setEntry(line, { serials })}
                />
              ) : null}
              {coming && !line.isService ? (
                <ChoiceChips options={RETURN_CONDITIONS} value={entry.condition} disabled={!editable} onChange={(condition) => setEntry(line, { condition })} />
              ) : null}
            </Card>
          );
        })}

        <Input label={WORDS.reason} value={form.reason} editable={editable} maxLength={300} onChangeText={(reason) => setForm((f) => ({ ...f, reason }))} />

        {preview.data && request && !preview.data.refusal ? (
          <>
            <Subtitle>{WORDS.credit}</Subtitle>
            <Card style={current ? undefined : styles.stale}>
              {preview.data.lines.map((line, index) => (
                <View key={`${line.billLineNo ?? 'x'}-${line.productId}-${index}`} style={styles.total}>
                  <Text style={styles.lineName}>{`${nameOf(line.billLineNo, line.productId)} · ${Number(line.quantity)} × ${money(Number(line.unitPrice))}`}</Text>
                  <Text style={styles.amount}>{money(Number(line.lineValue))}</Text>
                </View>
              ))}
              {creditRows(preview.data).map((row) => (
                <View key={row.label} style={styles.total}>
                  <Text style={row.strong ? styles.name : styles.lineName}>{row.label}</Text>
                  <Text style={row.strong ? styles.name : styles.amount}>{money(row.value)}</Text>
                </View>
              ))}
              {preview.data.noGstReversed ? <Muted>{WORDS.noGst}</Muted> : null}
            </Card>
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  row: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm },
  field: { flex: 1 },
  total: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, paddingVertical: 2 },
  lineName: { flex: 1, fontSize: typography.size.base, color: colors.text },
  amount: { fontSize: typography.size.base, color: colors.text },
  stale: { opacity: 0.5 },
});
