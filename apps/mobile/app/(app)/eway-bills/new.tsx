import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { useDeliveryNote } from '@/hooks/use-delivery-notes';
import { useCreateEwayBill } from '@/hooks/use-eway-bills';
import { useInvoice } from '@/hooks/use-master-data';
import { getApiErrorMessage } from '@/lib/api-error';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { emptyTransport, transportBody, type TransportForm } from '@/lib/eway-bill';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/**
 * A draft e-way bill from an invoice or a posted delivery note (mobile 3.4, V4): the server takes the goods, values
 * and addresses from it; the phone adds the vehicle, distance and transporter. Saved once per key.
 */
export default function NewEwayBillScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ invoiceId?: string; deliveryNoteId?: string }>();
  const invoiceQuery = useInvoice(params.invoiceId ?? '');
  const noteQuery = useDeliveryNote(params.deliveryNoteId ?? '');
  const [form, setForm] = useState<TransportForm>(emptyTransport);
  const [key] = useState(() => newDocumentKey('ewb'));
  const [unconfirmed, setUnconfirmed] = useState(false);
  const create = useCreateEwayBill();

  if (!hasPermission(user, 'shop:write') && !hasPermission(user, 'eway_bill:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make e-way bills." />
      </Screen>
    );
  }
  const query = params.invoiceId ? invoiceQuery : noteQuery;
  if (!params.invoiceId && !params.deliveryNoteId) return <Screen><EmptyState icon="car-outline" message="Open an invoice or a delivery and make its e-way bill from there." /></Screen>;
  if (query.isLoading) return <Screen><DetailSkeleton /></Screen>;
  if (query.isError || !query.data) return <Screen><ErrorState message="Could not load the document." onRetry={() => query.refetch()} /></Screen>;

  const invoice = params.invoiceId ? invoiceQuery.data : undefined;
  const note = params.deliveryNoteId ? noteQuery.data : undefined;
  const exported = invoice?.invoiceType === 'EXPORT_WITH_TAX' || invoice?.invoiceType === 'EXPORT_UNDER_LUT';
  const checked = transportBody(form);
  const set = (patch: Partial<TransportForm>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    if (!checked.body) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'E-way bills are made only while connected.');
    const from = invoice ? { invoiceId: invoice.id } : { deliveryNoteId: note!.id };
    try {
      const bill = await create.mutateAsync({ key, from, body: checked.body });
      showToast(`Draft e-way bill made from ${bill.documentNumber}`);
      router.replace(`/eway-bills/${bill.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') Alert.alert('Not made', getApiErrorMessage(error));
      else {
        setUnconfirmed(true);
        Alert.alert('Not confirmed', 'We couldn’t confirm the e-way bill was made. Tap Save again to check: it won’t be made twice.');
      }
    }
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Card>
            <Text style={styles.strong}>{invoice ? `Invoice ${invoice.invoiceNumber}` : `Delivery ${note?.dnNumber}`}</Text>
            <Muted>{(invoice ? invoice.customer?.customerName : note?.customer?.customerName) ?? ''}</Muted>
            <Muted>The goods, values and addresses come from this document.</Muted>
          </Card>
          {exported ? (
            <EmptyState icon="boat-outline" message="This is an export: its e-way bill goes to the port of export. Make it on the website, where the port is asked for." />
          ) : (
            <>
              <Input label="Vehicle number" value={form.vehicleNumber} autoCapitalize="characters" placeholder="KA01AB1234" editable={!unconfirmed} onChangeText={(vehicleNumber) => set({ vehicleNumber })} />
              <Input label="Distance (km)" value={form.distanceKm} keyboardType="number-pad" placeholder="1 to 4000" editable={!unconfirmed} onChangeText={(distanceKm) => set({ distanceKm })} />
              <Input label="Transporter name (optional)" value={form.transporterName} editable={!unconfirmed} maxLength={100} onChangeText={(transporterName) => set({ transporterName })} />
              <Input label="Transporter GSTIN (optional)" value={form.transporterGstin} autoCapitalize="characters" maxLength={15} editable={!unconfirmed} onChangeText={(transporterGstin) => set({ transporterGstin })} />
              <Muted>The vehicle and distance can wait for the draft, but the GST portal needs both to generate the bill.</Muted>
              <View style={styles.save}>
                {checked.problem ? <Muted>{checked.problem}</Muted> : null}
                <Button label={unconfirmed ? 'Save again' : 'Make the draft'} onPress={save} loading={create.isPending} disabled={!!checked.problem || create.isPending} />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
