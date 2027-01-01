import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { EarlierSavePanel } from '@/components/EarlierSavePanel';
import { DateField } from '@/components/DateField';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { FormSection } from '@/components/FormSection';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { Button, Card, EmptyState, Input, Muted, Screen } from '@/components/ui';
import { useFormDraft } from '@/hooks/use-form-draft';
import { mrKeys, useCreateMaterialRequest, type MaterialRequest, type MaterialRequestBody } from '@/hooks/use-material-requests';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useShops } from '@/hooks/use-shops';
import { draftKey } from '@/lib/form-draft';
import { haptics } from '@/lib/haptics';
import { addRequestLine, PURPOSES, requestItems, requestProblem, type RequestLine } from '@/lib/material-request';
import { hasAnyPermission } from '@/lib/permissions';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

/** `key` and `unconfirmed`: a draft an earlier version of the app kept, the second after a save got no answer. */
type Draft = { shopId: string; purpose: 'PURCHASE' | 'TRANSFER'; requiredBy: string; notes: string; lines: RequestLine[]; key?: string; unconfirmed?: boolean };
/** What is sent, with the form it came from so that a held save can be shown again. */
type Body = { request: MaterialRequestBody; shown: Draft };
const freshDraft = (shopId: string): Draft => ({ shopId, purpose: 'PURCHASE', requiredBy: '', notes: '', lines: [] });

/** New material request (mobile 3.3, T2): what the shop needs, to buy or to move in, saved once as a draft. */
export default function NewMaterialRequestScreen() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [form, setForm] = useState<Draft>(() => freshDraft(defaultShopId(user)));
  const create = useCreateMaterialRequest();

  const save = useSaveOnce<Body, MaterialRequest>({
    form: 'material-request-new',
    send: (body, key) => create.mutateAsync({ key, body: body.request }),
    onSaved: async (saved, screenOpen) => {
      await drafts.clear();
      void qc.invalidateQueries({ queryKey: mrKeys.all });
      showToast(saved.via === 'send' ? `Request ${saved.result.requestNumber} saved: send it for approval` : 'Request saved: send it for approval');
      if (screenOpen()) router.replace(`/material-requests/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  const drafts = useFormDraft<Draft>({
    key: draftKey('material-request-new', user),
    value: form,
    isEmpty: (d) => d.lines.length === 0,
    restore: (d) => {
      setForm({ ...freshDraft(d.shopId), ...d, lines: d.lines.map((l) => ({ ...l, notes: l.notes ?? '' })) });
      // A key that may hold an earlier version's save is only asked about, never sent again.
      if (!d.unconfirmed) save.adoptKey(d.key);
    },
  });

  // While the end of a save is not known, the form shows exactly what was sent.
  const shown = save.unknown?.body.shown ?? form;
  useEffect(() => {
    if (save.unknown) setForm(save.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  const set = (patch: Partial<Draft>) => {
    if (save.locked || form.unconfirmed) return;
    setForm((d) => ({ ...d, ...patch }));
    save.clearRefusal();
  };
  useEffect(() => {
    if (!form.shopId && shops.length) setForm((d) => ({ ...d, shopId: shops[0]!.id }));
  }, [form.shopId, shops]);

  if (!hasAnyPermission(user, 'shop:write', 'material_request:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t raise material requests." />
      </Screen>
    );
  }

  const items = requestItems(shown.lines);
  const problem = requestProblem(shown.shopId, shown.lines);
  const editable = !save.locked && !form.unconfirmed;
  const wrong = save.refusal?.fields ?? {};

  async function submit() {
    if (problem || !items.items) return haptics.error();
    await save.submit({
      request: {
        shopId: form.shopId,
        purpose: form.purpose,
        ...(form.requiredBy ? { requiredBy: form.requiredBy } : {}),
        ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        items: items.items,
      },
      shown: form,
    });
  }

  const startOver = async () => {
    await drafts.clear();
    setForm((d) => freshDraft(d.shopId));
  };
  // With a used key the form stays: only a key an earlier version left in it goes, so that it is not taken up again.
  const dropKey = () => setForm((d) => ({ ...d, key: undefined }));

  return (
    <Screen
      footer={
        <>
          {save.refusal ? <Text style={styles.error} accessibilityRole="alert">{save.refusal.message}</Text> : problem ? <Muted>{problem}</Muted> : null}
          {form.unconfirmed ? (
            <EarlierSavePanel
              oldKey={form.key}
              what="request"
              onFound={(_kind, id) => {
                void drafts.clear();
                void qc.invalidateQueries({ queryKey: mrKeys.all });
                router.replace(`/material-requests/${id}` as Href);
              }}
              onRelease={() => setForm((d) => ({ ...d, unconfirmed: false, key: undefined }))}
            />
          ) : save.unknown ? (
            <UnknownSavePanel save={save} what="request" onStartOver={startOver} onKeep={dropKey} />
          ) : (
            <Button label="Save" onPress={() => void submit()} loading={save.busy} disabled={!!problem || !save.ready || !drafts.ready || save.locked} />
          )}
        </>
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <FormSection title="New material request">
          {shops.length > 0 ? (
            <SelectField
              label="Shop"
              placeholder="Choose a shop"
              value={shown.shopId}
              options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
              disabled={isShopOnlyUser(user) || !editable}
              onChange={(shopId) => set({ shopId })}
              error={wrong.shopId}
            />
          ) : null}
          <SelectField label="To" value={shown.purpose} options={PURPOSES.map((p) => ({ value: p.value, label: p.label }))} disabled={!editable} onChange={(purpose) => set({ purpose: purpose as Draft['purpose'] })} />
          <DateField label="Needed by" value={shown.requiredBy} onChange={(requiredBy) => set({ requiredBy })} placeholder="Optional" error={wrong.requiredBy} />
        </FormSection>

        <FormSection title={`Products (${shown.lines.length})`}>
          {shown.lines.map((line, index) => (
            <Card key={line.productId}>
              <LineHeader title={`${index + 1}. ${line.label}`} onRemove={editable ? () => set({ lines: form.lines.filter((l) => l.productId !== line.productId) }) : undefined} />
              <View style={styles.row}>
                <View style={styles.field}>
                  <Input label="Quantity" keyboardType="decimal-pad" value={line.quantity} editable={editable} error={wrong[`items.${index}.quantity`]} onChangeText={(quantity) => set({ lines: form.lines.map((l) => (l.productId === line.productId ? { ...l, quantity } : l)) })} accessibilityLabel={`Line ${index + 1} quantity`} />
                </View>
                <View style={styles.field}>
                  <Input label="UOM" value={line.uom} editable={false} accessibilityLabel={`Line ${index + 1} unit`} />
                </View>
              </View>
              <Input label="Note" placeholder="Note" value={line.notes} editable={editable} onChangeText={(notes) => set({ lines: form.lines.map((l) => (l.productId === line.productId ? { ...l, notes } : l)) })} accessibilityLabel={`Line ${index + 1} note`} />
            </Card>
          ))}
          {editable ? <ProductPicker shopId={shown.shopId || undefined} placeholder="Add product: search by code or name" onPick={(product) => set({ lines: addRequestLine(form.lines, product) })} /> : null}
        </FormSection>

        <FormSection title="Notes">
          <Input value={shown.notes} editable={editable} multiline onChangeText={(notes) => set({ notes })} maxLength={1000} accessibilityLabel="Notes" error={wrong.notes} />
        </FormSection>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
  error: { color: colors.dangerSolid, fontSize: 14 },
});
