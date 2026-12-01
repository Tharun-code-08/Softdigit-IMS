import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DateField } from '@/components/DateField';
import { LineHeader } from '@/components/LineHeader';
import { SelectSheet } from '@/components/SelectSheet';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ChoiceChips, ShopChips } from '@/components/ShopChips';
import { SupplierPicker } from '@/components/SupplierPicker';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, ListRow, Muted, Screen, Subtitle } from '@/components/ui';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useSupplier } from '@/hooks/use-master-data';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useBillAccounts, useCreateExpenseBill, type BillPreview, type ExpenseBillBody } from '@/hooks/use-supplier-bills';
import { getApiErrorMessage } from '@/lib/api-error';
import { billItems, newBillLine, type BillLineDraft } from '@/lib/documents/bill-lines';
import { GST_RATES } from '@/lib/documents/sale-lines';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { canMakeBills } from '@/lib/permissions';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

type PickedSupplier = { id: string; supplierName: string; supplierCode?: string | null };

type Draft = {
  shopId: string;
  supplier: PickedSupplier | null;
  billDate: string;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  reverseCharge: boolean;
  lines: BillLineDraft[];
  key: string;
  unconfirmed: boolean;
};

const freshDraft = (shopId: string): Draft => ({
  shopId,
  supplier: null,
  billDate: localDateString(),
  supplierInvoiceNumber: '',
  supplierInvoiceDate: '',
  reverseCharge: false,
  lines: [],
  key: newDocumentKey('bill'),
  unconfirmed: false,
});

/**
 * A supplier bill without a goods receipt: an expense, a service or an asset (mobile 2.4, Q3). Each line is charged
 * to an account; the server works out the GST, any TDS and what the supplier is owed.
 */
export default function NewExpenseBillScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ supplierId?: string }>();
  const online = useIsOnline();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const accountsQuery = useBillAccounts(canMakeBills(user));
  const [draft, setDraft] = useState<Draft>(() => freshDraft(defaultShopId(user)));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  useSoleShop(shops, draft.shopId, (shopId) => set({ shopId }));
  const setLine = (key: string, patch: Partial<BillLineDraft>) => set({ lines: draft.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) });
  const [accountFor, setAccountFor] = useState<string | null>(null);
  const lineSeq = useRef(0);
  const create = useCreateExpenseBill();

  const drafts = useFormDraft<Draft>({
    key: draftKey('supplier-bill-new', user?.id),
    value: draft,
    isEmpty: (d) => !d.supplier && d.lines.length === 0,
    restore: (d) => setDraft(d),
  });

  const linked = useSupplier(params.supplierId ?? '');
  useEffect(() => {
    if (!drafts.ready || drafts.restored || draft.supplier || !linked.data) return;
    set({ supplier: { id: linked.data.id, supplierName: linked.data.supplierName, supplierCode: linked.data.supplierCode } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.ready, drafts.restored, linked.data]);

  const booksActive = accountsQuery.data?.booksActive ?? false;
  const accountOptions = (accountsQuery.data?.accounts ?? []).map((a) => ({ value: a.id, label: `${a.code} ${a.name}`, description: a.rootType === 'ASSET' ? 'Asset' : 'Expense' }));
  const items = billItems(draft.lines, booksActive);
  const body: ExpenseBillBody | null =
    draft.shopId && draft.supplier && items.items
      ? {
          shopId: draft.shopId,
          supplierId: draft.supplier.id,
          billDate: draft.billDate,
          ...(draft.supplierInvoiceNumber.trim() ? { supplierInvoiceNumber: draft.supplierInvoiceNumber.trim() } : {}),
          ...(draft.supplierInvoiceDate ? { supplierInvoiceDate: draft.supplierInvoiceDate } : {}),
          ...(draft.reverseCharge ? { reverseCharge: true } : {}),
          items: items.items,
        }
      : null;
  const preview = useDocumentPreview<BillPreview>('/supplier-bills/preview', accountsQuery.isSuccess ? body : null);
  const current = body !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const editable = !draft.unconfirmed && !create.isPending;

  if (!canMakeBills(user)) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t record supplier bills in this workspace." />
      </Screen>
    );
  }

  async function save() {
    if (!body) return;
    if (!online) {
      Alert.alert('You’re offline', 'Bills are saved only while connected. This one is kept on your phone.');
      return;
    }
    try {
      const bill = await create.mutateAsync({ key: draft.key, body });
      await drafts.clear();
      setDraft(freshDraft(draft.shopId));
      showToast(`Bill ${bill.billNumber} saved`);
      router.replace(`/supplier-bills/${bill.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') {
        set({ unconfirmed: false });
        Alert.alert('Not saved', getApiErrorMessage(error));
      } else {
        set({ unconfirmed: true });
        Alert.alert('Not confirmed', 'We couldn’t confirm the bill was saved. Tap Save again to check: it won’t be saved twice.');
      }
    }
  }

  function confirmSave() {
    if (!preview.data || !draft.supplier) return;
    if (draft.unconfirmed) return void save();
    Alert.alert('Save bill?', `${draft.supplier.supplierName}: ${formatMoney(Number(preview.data.totals.totalValue), preview.data.currency)}, of which you pay them ${formatMoney(Number(preview.data.payable), preview.data.currency)}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => void save() },
    ]);
  }

  const problem = !online
    ? 'You’re offline. The bill is kept on this phone until you’re connected.'
    : accountsQuery.isError
      ? getApiErrorMessage(accountsQuery.error)
      : !draft.supplier
        ? 'Choose the supplier.'
        : items.problem
          ? items.problem
          : preview.isError
            ? getApiErrorMessage(preview.error)
            : !current
              ? 'Working out the totals…'
              : null;

  const extra = preview.data
    ? [
        ...(preview.data.tds ? [{ label: `TDS deducted (${preview.data.tds.sectionCode}, ${Number(preview.data.tds.rate)}%)`, value: preview.data.tds.amount }] : []),
        { label: 'You pay the supplier', value: preview.data.payable },
        ...(preview.data.reverseCharge ? [{ label: 'GST you pay the government', value: preview.data.reverseChargeTax }] : []),
        ...(Number(preview.data.blockedTax) > 0 ? [{ label: 'GST you cannot claim back', value: preview.data.blockedTax }] : []),
      ]
    : [];

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {draft.unconfirmed ? (
            <Card style={styles.warning}>
              <Text style={styles.warningTitle}>Save not confirmed</Text>
              <Muted>The last save got no answer, so the bill may already exist. Save again to check: the server returns it instead of making a second one.</Muted>
            </Card>
          ) : null}

          {shops.length > 1 ? (
            <>
              <Subtitle>Shop</Subtitle>
              <ShopChips shops={shops} value={draft.shopId} onChange={(shopId) => set({ shopId })} disabled={isShopOnlyUser(user) || !editable} />
            </>
          ) : null}

          <Subtitle>Supplier</Subtitle>
          {draft.supplier ? (
            <Card>
              <Text style={styles.name}>{draft.supplier.supplierName}</Text>
              {draft.supplier.supplierCode ? <Muted>{draft.supplier.supplierCode}</Muted> : null}
              {editable ? <Button label="Change supplier" variant="secondary" size="sm" onPress={() => set({ supplier: null })} /> : null}
            </Card>
          ) : (
            <SupplierPicker onPick={(s) => set({ supplier: { id: s.id, supplierName: s.supplierName, supplierCode: s.supplierCode } })} />
          )}

          <Input label="Supplier’s invoice number" value={draft.supplierInvoiceNumber} editable={editable} onChangeText={(v) => set({ supplierInvoiceNumber: v })} placeholder="As printed on their bill" autoCapitalize="characters" />
          <DateField label="Supplier’s invoice date" value={draft.supplierInvoiceDate} onChange={(v) => editable && set({ supplierInvoiceDate: v })} placeholder="Optional" />
          <DateField label="Bill date (in your books)" value={draft.billDate} onChange={(v) => editable && set({ billDate: v })} />
          <Muted>GST</Muted>
          <ChoiceChips
            options={[
              { value: 'charged', label: 'Supplier charged GST' },
              { value: 'rcm', label: 'Reverse charge' },
            ]}
            value={draft.reverseCharge ? 'rcm' : 'charged'}
            onChange={(v) => set({ reverseCharge: v === 'rcm' })}
            disabled={!editable}
          />

          <Subtitle>{`Lines (${draft.lines.length})`}</Subtitle>
          {draft.lines.map((line, index) => (
            <Card key={line.key}>
              <LineHeader title={line.description || `Line ${index + 1}`} onRemove={editable ? () => set({ lines: draft.lines.filter((l) => l.key !== line.key) }) : undefined} />
              <Input label="What it is for" value={line.description} editable={editable} onChangeText={(description) => setLine(line.key, { description })} placeholder="e.g. Shop electricity, October" />
              <ListRow
                title={line.accountLabel || (booksActive ? 'Choose the account' : 'Account (optional)')}
                subtitle="Charged to"
                onPress={editable && accountOptions.length ? () => setAccountFor(line.key) : undefined}
              />
              <View style={styles.row}>
                <View style={styles.field}>
                  <Input label="Quantity" keyboardType="decimal-pad" value={line.quantity} editable={editable} onChangeText={(quantity) => setLine(line.key, { quantity })} />
                </View>
                <View style={styles.field}>
                  <Input label="Amount each" keyboardType="decimal-pad" value={line.unitCost} editable={editable} onChangeText={(unitCost) => setLine(line.key, { unitCost })} />
                </View>
              </View>
              <Muted>GST rate</Muted>
              <ChoiceChips
                options={GST_RATES.map((rate) => ({ value: rate, label: `${rate}%` }))}
                value={line.gstRate as (typeof GST_RATES)[number] | ''}
                onChange={(gstRate) => setLine(line.key, { gstRate })}
                disabled={!editable}
              />
            </Card>
          ))}
          {editable ? <Button label="Add a line" variant="secondary" icon="add" onPress={() => set({ lines: [...draft.lines, newBillLine(`l-${Date.now()}-${(lineSeq.current += 1)}`)] })} /> : null}

          {preview.data && body ? (
            <>
              <Subtitle>Totals</Subtitle>
              <ServerTotalsCard lines={preview.data.lines} totals={preview.data.totals} pricesIncludeTax={preview.data.pricesIncludeTax} currency={preview.data.currency} extra={extra} stale={!current} />
            </>
          ) : null}

          <View style={styles.save}>
            {problem ? <Muted style={preview.isError || accountsQuery.isError ? styles.problem : undefined}>{problem}</Muted> : null}
            <Button label={draft.unconfirmed ? 'Save again' : 'Save bill'} onPress={confirmSave} loading={create.isPending} disabled={!!problem || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>

      <SelectSheet
        visible={accountFor !== null}
        title="Charged to"
        options={accountOptions}
        value={draft.lines.find((l) => l.key === accountFor)?.accountId ?? ''}
        onSelect={(accountId) => {
          const option = accountOptions.find((o) => o.value === accountId);
          if (accountFor) setLine(accountFor, { accountId, accountLabel: option?.label ?? '' });
          setAccountFor(null);
        }}
        onClose={() => setAccountFor(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  warning: { borderColor: colors.warning, borderWidth: 1 },
  warningTitle: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text, marginBottom: spacing.xs },
  problem: { color: colors.danger },
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
