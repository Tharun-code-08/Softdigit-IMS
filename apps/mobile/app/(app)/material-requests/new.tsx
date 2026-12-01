import { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { DateField } from '@/components/DateField';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { ChoiceChips, ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useCreateMaterialRequest, type MaterialRequestBody } from '@/hooks/use-material-requests';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { draftKey } from '@/lib/form-draft';
import { addRequestLine, requestItems, type RequestLine } from '@/lib/material-request';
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
  const drafts = useFormDraft<Draft>({ key: draftKey('material-request-new', user?.id), value: draft, isEmpty: (d) => d.lines.length === 0, restore: (d) => setDraft(d) });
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
  const editable = !draft.unconfirmed && !create.isPending;
  const body: MaterialRequestBody | null =
    draft.shopId && items.items ? { shopId: draft.shopId, purpose: draft.purpose, ...(draft.requiredBy ? { requiredBy: draft.requiredBy } : {}), ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}), items: items.items } : null;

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
          {shops.length > 1 ? (
            <>
              <Subtitle>For the shop</Subtitle>
              <ShopChips shops={shops} value={draft.shopId} onChange={(shopId) => set({ shopId })} disabled={isShopOnlyUser(user) || !editable} />
            </>
          ) : null}
          <ChoiceChips
            options={[
              { value: 'PURCHASE', label: 'To buy' },
              { value: 'TRANSFER', label: 'To move from another shop' },
            ]}
            value={draft.purpose}
            onChange={(purpose) => set({ purpose })}
            disabled={!editable}
          />
          <DateField label="Needed by" value={draft.requiredBy} onChange={(requiredBy) => editable && set({ requiredBy })} placeholder="Optional" />
          <Subtitle>{`Products (${draft.lines.length})`}</Subtitle>
          {draft.lines.map((line) => (
            <Card key={line.productId}>
              <LineHeader title={line.label} onRemove={editable ? () => set({ lines: draft.lines.filter((l) => l.productId !== line.productId) }) : undefined} />
              <Input label={`Quantity (${line.uom})`} keyboardType="decimal-pad" value={line.quantity} editable={editable} onChangeText={(quantity) => set({ lines: draft.lines.map((l) => (l === line ? { ...l, quantity } : l)) })} />
            </Card>
          ))}
          {editable ? <ProductPicker shopId={draft.shopId || undefined} onPick={(product) => set({ lines: addRequestLine(draft.lines, product) })} /> : null}
          <Input label="Notes (optional)" value={draft.notes} editable={editable} onChangeText={(notes) => set({ notes })} maxLength={500} />
          <View style={styles.save}>
            {items.problem ? <Muted>{items.problem}</Muted> : null}
            <Button label={draft.unconfirmed ? 'Save again' : 'Save request'} onPress={save} loading={create.isPending} disabled={!body || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({ save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm } });
