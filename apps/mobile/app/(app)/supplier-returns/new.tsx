import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DateField } from '@/components/DateField';
import { FormSection } from '@/components/FormSection';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { showToast } from '@/components/Toast';
import { Card, EmptyState, Input, Muted, Screen } from '@/components/ui';
import { useGoodsReceipt, useGoodsReceipts, type GoodsReceipt } from '@/hooks/use-goods-receipts';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useSerialsOn } from '@/hooks/use-serials';
import { useCreateSupplierReturn, type SupplierReturn, type SupplierReturnBody } from '@/hooks/use-supplier-returns';
import { formatDate } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { hasPermission } from '@/lib/permissions';
import { REASONS, returnItems, supplierReturnBody, supplierReturnProblem, type ReturnLine } from '@/lib/supplier-return';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

type Shown = { grId: string; returnDate: string; supplierRef: string; internalCcEmail: string; remarks: string; lines: ReturnLine[] };

/** A chosen receipt's lines, none picked yet. */
function linesOf(gr: GoodsReceipt, serialsOn: boolean): ReturnLine[] {
  return gr.items.map((i) => ({
    grItemId: i.id,
    label: `${i.product.productCode} — ${i.product.description}`,
    received: i.quantity,
    uom: i.uom,
    enabled: false,
    quantity: '',
    reason: 'DAMAGED',
    serialised: serialsOn && Boolean((i.product as { isSerialised?: boolean }).isSerialised),
    serials: [],
  }));
}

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
  const create = useCreateSupplierReturn();
  const queryClient = useQueryClient();
  /** The receipt whose lines were put back from a held save: they are not started afresh. */
  const restored = useRef<string | null>(null);
  // One name whatever the receipt, so that an unfinished return is found however this screen is opened.
  const save = useSaveOnce<{ request: SupplierReturnBody; shown: Shown }, SupplierReturn>({
    form: 'supplier-return-new',
    send: (body, key) => create.mutateAsync({ key, body: body.request }),
    onSaved: (saved, screenOpen) => {
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      showToast(saved.via === 'send' ? `Return ${saved.result.returnNumber} saved: add photos, then send it` : 'Return saved: add photos, then send it');
      if (screenOpen()) router.replace(`/supplier-returns/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  // A save from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (!save.unknown) return;
    const sent = save.unknown.body.shown;
    restored.current = sent.grId;
    setGrId(sent.grId);
    setReturnDate(sent.returnDate);
    setSupplierRef(sent.supplierRef);
    setInternalCcEmail(sent.internalCcEmail);
    setRemarks(sent.remarks);
    setLines(sent.lines);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  const receiptOptions = useMemo(
    () => (receipts.data?.items ?? []).map((r) => ({ value: r.id, label: r.grNumber, description: `${r.supplierName} · ${formatDate(r.grDate)}` })),
    [receipts.data],
  );

  // Choosing another receipt starts its lines afresh, as on the web. Only the receipt changing does this: a setting
  // that loads late (serial numbers) must not wipe the lines already picked.
  const serialsOnRef = useRef(serialsOn);
  serialsOnRef.current = serialsOn;
  useEffect(() => {
    if (restored.current && (!gr || gr.id === restored.current)) return;
    setLines(gr ? linesOf(gr, serialsOnRef.current) : []);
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

  const onSave = () => {
    if (problem || !checked.items) return;
    void save.submit({ request: supplierReturnBody(form, checked.items), shown: { grId, returnDate, supplierRef, internalCcEmail, remarks, lines } });
  };
  const startOver = () => {
    restored.current = null;
    setSupplierRef('');
    setInternalCcEmail('');
    setRemarks('');
    setReturnDate(localDateString());
    setLines(gr ? linesOf(gr, serialsOn) : []);
  };
  const locked = save.locked;

  return (
    <Screen
      footer={<SaveFooter save={save} what="return" label="Save as Draft" onSave={onSave} reason={problem} onStartOver={startOver} />}
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <FormSection title="Return Details">
          <SelectField
            label="Goods Receipt"
            placeholder="Select a posted goods receipt"
            value={grId}
            options={receiptOptions}
            disabled={locked}
            onChange={(id) => {
              restored.current = null;
              setGrId(id);
            }}
          />
          {receipts.isSuccess && receiptOptions.length === 0 ? <Muted>No posted goods receipts yet.</Muted> : null}
          <DateField label="Return Date" value={returnDate} onChange={(d) => !locked && setReturnDate(d)} error={returnDate > localDateString() ? 'Return date cannot be in the future' : null} />
          <Input label="Supplier Ref" value={supplierRef} editable={!locked} placeholder="Optional supplier reference" onChangeText={setSupplierRef} />
          <Input label="Internal CC Email" value={internalCcEmail} editable={!locked} placeholder="buyer@company.com" keyboardType="email-address" autoCapitalize="none" onChangeText={setInternalCcEmail} />
          <Input label="Remarks" value={remarks} editable={!locked} multiline placeholder="Internal notes or supplier context" maxLength={500} onChangeText={setRemarks} />
        </FormSection>

        <FormSection title="Items" hint={gr ? `${gr.grNumber} · ${gr.supplierName}. Select the lines that go back.` : 'Choose a goods receipt to see its lines.'}>
          {grId && grQuery.isLoading ? <Muted>Loading the receipt…</Muted> : null}
          {grId && grQuery.isError ? <Muted style={styles.error}>Could not load the goods receipt.</Muted> : null}
          {lines.map((line) => (
            <Card key={line.grItemId}>
              <Pressable
                onPress={() => !locked && update(line.grItemId, { enabled: !line.enabled })}
                style={styles.pick}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: line.enabled, disabled: locked }}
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
                    editable={!locked}
                    onChangeText={(quantity) => update(line.grItemId, { quantity })}
                  />
                  <SelectField label="Reason" value={line.reason} options={REASONS.map((r) => ({ value: r.value, label: r.label }))} disabled={locked} onChange={(reason) => update(line.grItemId, { reason: reason as ReturnLine['reason'] })} />
                  {line.serialised && line.quantity.trim() && Number(line.quantity) > 0 ? (
                    <SerialLineButton
                      label={line.label}
                      quantity={line.quantity}
                      mode="out"
                      productId={gr?.items.find((i) => i.id === line.grItemId)?.productId ?? ''}
                      shopId={gr?.shopId}
                      value={line.serials ?? []}
                      disabled={locked}
                      onChange={(serials) => update(line.grItemId, { serials })}
                    />
                  ) : null}
                </>
              ) : null}
            </Card>
          ))}
        </FormSection>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pick: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 },
  pickText: { flex: 1 },
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  error: { color: colors.danger },
});
