import { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { DateField } from '@/components/DateField';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { FormSection } from '@/components/FormSection';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useCreateMaterialRequest, type MaterialRequestBody } from '@/hooks/use-material-requests';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { draftKey } from '@/lib/form-draft';
import { addRequestLine, PURPOSES, requestItems, requestProblem, type RequestLine } from '@/lib/material-request';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

type Draft = { shopId: string; purpose: 'PURCHASE' | 'TRANSFER'; requiredBy: string; notes: string; lines: RequestLine[]; key: string; unconfirmed: boolean };
const freshDraft = (shopId: string): Draft => ({ shopId, purpose: 'PURCHASE', requiredBy: '', notes: '', lines: [], key: newDocumentKey('mr'), unconfirmed: false });

/** New material request (mobile 3.3, T2): what the shop needs, to buy or to move in, saved once as a draft. */
export default function NewMaterialRequestScreen() {
  const user = useAuthStore((s) => s.user);
  const online = useIsOnline();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [draft, setDraft] = useState<Draft>(() => freshDraft(defaultShopId(user)));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const create = useCreateMaterialRequest();
  const drafts = useFormDraft<Draft>({ key: draftKey('material-request-new', user?.id), value: draft, isEmpty: (d) => d.lines.length === 0, restore: (d) => setDraft({ ...d, lines: d.lines.map((l) => ({ ...l, notes: l.notes ?? '' })) }) });
  useEffect(() => {
    if (!draft.shopId && shops.length) set({ shopId: shops[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shops.length]);

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t raise material requests." />
      </Screen>
    );
  }

  const items = requestItems(draft.lines);
  const problem = requestProblem(draft.shopId, draft.lines);
  const editable = !draft.unconfirmed && !create.isPending;
  const body: MaterialRequestBody | null =
    !problem && draft.shopId && items.items ? { shopId: draft.shopId, purpose: draft.purpose, ...(draft.requiredBy ? { requiredBy: draft.requiredBy } : {}), ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}), items: items.items } : null;

  async function save() {
    if (!body) return;
    if (!online) return void Alert.alert('You’re offline', 'Requests are saved only while connected. This one is kept on your phone.');
    try {
      const request = await create.mutateAsync({ key: draft.key, body });
      await drafts.clear();
      setDraft(freshDraft(draft.shopId));
      showToast(`Request ${request.requestNumber} saved: send it for approval`);
      router.replace(`/material-requests/${request.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') {
        set({ unconfirmed: false });
        Alert.alert('Not saved', getApiErrorMessage(error));
      } else {
        set({ unconfirmed: true });
        Alert.alert('Not confirmed', 'We couldn’t confirm the request was saved. Tap Save again to check: it won’t be saved twice.');
      }
    }
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <FormSection title="New material request">
            {shops.length > 0 ? (
              <SelectField
                label="Shop"
                placeholder="Choose a shop"
                value={draft.shopId}
                options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
                disabled={isShopOnlyUser(user) || !editable}
                onChange={(shopId) => set({ shopId })}
              />
            ) : null}
            <SelectField label="To" value={draft.purpose} options={PURPOSES.map((p) => ({ value: p.value, label: p.label }))} disabled={!editable} onChange={(purpose) => set({ purpose: purpose as Draft['purpose'] })} />
            <DateField label="Needed by" value={draft.requiredBy} onChange={(requiredBy) => editable && set({ requiredBy })} placeholder="Optional" />
          </FormSection>

          <FormSection title={`Products (${draft.lines.length})`}>
            {draft.lines.map((line, index) => (
              <Card key={line.productId}>
                <LineHeader title={`${index + 1}. ${line.label}`} onRemove={editable ? () => set({ lines: draft.lines.filter((l) => l.productId !== line.productId) }) : undefined} />
                <View style={styles.row}>
                  <View style={styles.field}>
                    <Input label="Quantity" keyboardType="decimal-pad" value={line.quantity} editable={editable} onChangeText={(quantity) => set({ lines: draft.lines.map((l) => (l === line ? { ...l, quantity } : l)) })} accessibilityLabel={`Line ${index + 1} quantity`} />
                  </View>
                  <View style={styles.field}>
                    <Input label="UOM" value={line.uom} editable={false} accessibilityLabel={`Line ${index + 1} unit`} />
                  </View>
                </View>
                <Input label="Note" placeholder="Note" value={line.notes} editable={editable} onChangeText={(notes) => set({ lines: draft.lines.map((l) => (l === line ? { ...l, notes } : l)) })} accessibilityLabel={`Line ${index + 1} note`} />
              </Card>
            ))}
            {editable ? <ProductPicker shopId={draft.shopId || undefined} placeholder="Add product: search by code or name" onPick={(product) => set({ lines: addRequestLine(draft.lines, product) })} /> : null}
          </FormSection>

          <FormSection title="Notes">
            <Input value={draft.notes} editable={editable} multiline onChangeText={(notes) => set({ notes })} maxLength={1000} accessibilityLabel="Notes" />
          </FormSection>
          <View style={styles.save}>
            {problem ? <Muted>{problem}</Muted> : null}
            <Button label={draft.unconfirmed ? 'Save again' : 'Save'} onPress={save} loading={create.isPending} disabled={!body || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
