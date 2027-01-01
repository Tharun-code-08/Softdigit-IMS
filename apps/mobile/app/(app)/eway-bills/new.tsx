import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { SaveFooter } from '@/components/SaveFooter';
import { showToast } from '@/components/Toast';
import { Card, EmptyState, Input, Muted, Screen } from '@/components/ui';
import { useDeliveryNote } from '@/hooks/use-delivery-notes';
import { useCreateEwayBill, type EwayBill } from '@/hooks/use-eway-bills';
import { useInvoice } from '@/hooks/use-master-data';
import { useSaveOnce } from '@/hooks/use-save-once';
import { emptyTransport, transportBody, type TransportBody, type TransportForm } from '@/lib/eway-bill';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

type Body = { from: { invoiceId: string } | { deliveryNoteId: string }; body: TransportBody; shown: TransportForm };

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
  const create = useCreateEwayBill();
  const queryClient = useQueryClient();
  const source = params.invoiceId || params.deliveryNoteId;
  const save = useSaveOnce<Body, EwayBill>({
    form: source ? `eway-bill:${source}` : null,
    send: ({ from, body }, key) => create.mutateAsync({ key, from, body }),
    onSaved: (saved, screenOpen) => {
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      showToast(saved.via === 'send' ? `Draft e-way bill made from ${saved.result.documentNumber}` : 'Draft e-way bill made');
      if (screenOpen()) router.replace(`/eway-bills/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  // A save from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (save.unknown) setForm(save.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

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
  const set = (patch: Partial<TransportForm>) => {
    save.clearRefusal();
    setForm((f) => ({ ...f, ...patch }));
  };

  const onSave = () => {
    if (!checked.body) return;
    const from = invoice ? { invoiceId: invoice.id } : { deliveryNoteId: note!.id };
    void save.submit({ from, body: checked.body, shown: form });
  };

  return (
    <Screen
      footer={
        // An export has no draft to make here.
        exported && !save.unknown ? null : (
          <SaveFooter save={save} what="e-way bill" label="Make the draft" onSave={onSave} reason={checked.problem} onStartOver={() => setForm(emptyTransport)} />
        )
      }
    >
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
            <Input label="Vehicle number" value={form.vehicleNumber} autoCapitalize="characters" placeholder="KA01AB1234" editable={!save.locked} onChangeText={(vehicleNumber) => set({ vehicleNumber })} />
            <Input label="Distance (km)" value={form.distanceKm} keyboardType="number-pad" placeholder="1 to 4000" editable={!save.locked} onChangeText={(distanceKm) => set({ distanceKm })} />
            <Input label="Transporter name (optional)" value={form.transporterName} editable={!save.locked} maxLength={100} onChangeText={(transporterName) => set({ transporterName })} />
            <Input label="Transporter GSTIN (optional)" value={form.transporterGstin} autoCapitalize="characters" maxLength={15} editable={!save.locked} onChangeText={(transporterGstin) => set({ transporterGstin })} />
            <Muted>The vehicle and distance can wait for the draft, but the GST portal needs both to generate the bill.</Muted>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
