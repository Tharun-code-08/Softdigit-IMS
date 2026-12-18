import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DateField } from '@/components/DateField';
import { FormSection } from '@/components/FormSection';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { useGoodsReceipt, useGoodsReceipts } from '@/hooks/use-goods-receipts';
import { useSerialsOn } from '@/hooks/use-serials';
import { useCreateSupplierReturn } from '@/hooks/use-supplier-returns';
import { getApiErrorMessage } from '@/lib/api-error';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { formatDate } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { REASONS, returnItems, supplierReturnBody, supplierReturnProblem, type ReturnLine } from '@/lib/supplier-return';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/**
 * New supplier return, laid out as on the web: Return Details (the posted goods receipt, return date, supplier
 * reference, internal CC email, remarks), then the receipt's lines to pick, each with its GR Qty, UOM, Return Qty and
 * Reason (and serials for a serial-numbered product). A saved return then gets photos and is sent to the supplier.
 */
export default function NewSupplierReturnScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ grId?: string }>();
  const [grId, setGrId] = useState(params.grId ?? '');
  const receipts = useGoodsReceipts({ shopId: user?.shopId ?? undefined, status: 'POSTED', take: 200 });
  const grQuery = useGoodsReceipt(grId);
  const gr = grQuery.data;
  const serialsOn = useSerialsOn();
  const [lines, setLines] = useState<ReturnLine[]>([]);
  const [returnDate, setReturnDate] = useState(localDateString);
  const [supplierRef, setSupplierRef] = useState('');
  const [internalCcEmail, setInternalCcEmail] = useState('');
  const [remarks, setRemarks] = useState('');
  const [key] = useState(() => newDocumentKey('srt'));
  const [unconfirmed, setUnconfirmed] = useState(false);
  const create = useCreateSupplierReturn();

  const receiptOptions = useMemo(
    () => (receipts.data?.items ?? []).map((r) => ({ value: r.id, label: r.grNumber, description: `${r.supplierName} · ${formatDate(r.grDate)}` })),
    [receipts.data],
  );

  // Choosing another receipt starts its lines afresh, as on the web. Only the receipt changing does this: a setting
  // that loads late (serial numbers) must not wipe the lines already picked.
  const serialsOnRef = useRef(serialsOn);
  serialsOnRef.current = serialsOn;
  useEffect(() => {
    if (!gr) {
      setLines([]);
      return;
    }
    const serialsOn = serialsOnRef.current;
    setLines(
      gr.items.map((i) => ({
        grItemId: i.id,
        label: `${i.product.productCode} — ${i.product.description}`,
        received: i.quantity,
        uom: i.uom,
        enabled: false,
        quantity: '',
        reason: 'DAMAGED',
        serialised: serialsOn && Boolean((i.product as { isSerialised?: boolean }).isSerialised),
        serials: [],
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gr?.id]);

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t return goods to suppliers." />
      </Screen>
    );
  }

  const checked = returnItems(lines);
  const form = { goodsReceiptId: grId, returnDate, supplierRef, internalCcEmail, remarks };
  const formProblem = supplierReturnProblem(form, localDateString());
  const problem = formProblem ?? checked.problem;
  const update = (grItemId: string, patch: Partial<ReturnLine>) => setLines((prev) => prev.map((l) => (l.grItemId === grItemId ? { ...l, ...patch } : l)));

  async function save() {
    if (problem || !checked.items) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Returns are saved only while connected.');
    try {
      const ret = await create.mutateAsync({ key, body: supplierReturnBody(form, checked.items) });
      showToast(`Return ${ret.returnNumber} saved: add photos, then send it`);
      router.replace(`/supplier-returns/${ret.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') Alert.alert('Not saved', getApiErrorMessage(error));
      else {
        setUnconfirmed(true);
        Alert.alert('Not confirmed', 'We couldn’t confirm the return was saved. Tap Save again to check: it won’t be saved twice.');
      }
    }
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <FormSection title="Return Details">
            <SelectField
              label="Goods Receipt"
              placeholder="Select a posted goods receipt"
              value={grId}
              options={receiptOptions}
              disabled={unconfirmed}
              onChange={setGrId}
            />
            {receipts.isSuccess && receiptOptions.length === 0 ? <Muted>No posted goods receipts yet.</Muted> : null}
            <DateField label="Return Date" value={returnDate} onChange={(d) => !unconfirmed && setReturnDate(d)} error={returnDate > localDateString() ? 'Return date cannot be in the future' : null} />
            <Input label="Supplier Ref" value={supplierRef} editable={!unconfirmed} placeholder="Optional supplier reference" onChangeText={setSupplierRef} />
            <Input label="Internal CC Email" value={internalCcEmail} editable={!unconfirmed} placeholder="buyer@company.com" keyboardType="email-address" autoCapitalize="none" onChangeText={setInternalCcEmail} />
            <Input label="Remarks" value={remarks} editable={!unconfirmed} multiline placeholder="Internal notes or supplier context" maxLength={500} onChangeText={setRemarks} />
          </FormSection>

          <FormSection title="Items" hint={gr ? `${gr.grNumber} · ${gr.supplierName}. Select the lines that go back.` : 'Choose a goods receipt to see its lines.'}>
            {grId && grQuery.isLoading ? <Muted>Loading the receipt…</Muted> : null}
            {grId && grQuery.isError ? <Muted style={styles.error}>Could not load the goods receipt.</Muted> : null}
            {lines.map((line) => (
              <Card key={line.grItemId}>
                <Pressable
                  onPress={() => !unconfirmed && update(line.grItemId, { enabled: !line.enabled })}
                  style={styles.pick}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: line.enabled, disabled: unconfirmed }}
                  accessibilityLabel={`Select ${line.label}`}
                >
                  <Ionicons name={line.enabled ? 'checkbox' : 'square-outline'} size={24} color={line.enabled ? colors.primary : colors.muted} />
                  <View style={styles.pickText}>
                    <Text style={styles.strong}>{line.label}</Text>
                    <Muted>{`GR Qty ${line.received}${line.uom ? ` ${line.uom}` : ''}`}</Muted>
                  </View>
                </Pressable>
                {line.enabled ? (
                  <>
                    <Input
                      label="Return Qty"
                      keyboardType="decimal-pad"
                      value={line.quantity}
                      placeholder="0"
                      editable={!unconfirmed}
                      onChangeText={(quantity) => update(line.grItemId, { quantity })}
                    />
                    <SelectField label="Reason" value={line.reason} options={REASONS.map((r) => ({ value: r.value, label: r.label }))} disabled={unconfirmed} onChange={(reason) => update(line.grItemId, { reason: reason as ReturnLine['reason'] })} />
                    {line.serialised && line.quantity.trim() && Number(line.quantity) > 0 ? (
                      <SerialLineButton
                        label={line.label}
                        quantity={line.quantity}
                        mode="out"
                        productId={gr?.items.find((i) => i.id === line.grItemId)?.productId ?? ''}
                        shopId={gr?.shopId}
                        value={line.serials ?? []}
                        disabled={unconfirmed}
                        onChange={(serials) => update(line.grItemId, { serials })}
                      />
                    ) : null}
                  </>
                ) : null}
              </Card>
            ))}
          </FormSection>

          <View style={styles.save}>
            {problem ? <Muted>{problem}</Muted> : null}
            <Button label={unconfirmed ? 'Save again' : 'Save as Draft'} onPress={save} loading={create.isPending} disabled={!!problem || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pick: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 },
  pickText: { flex: 1 },
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  error: { color: colors.danger },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
