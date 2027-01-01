import { useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, useLocalSearchParams, type Href } from 'expo-router';
import { confirmAlert } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { DateField } from '@/components/DateField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { PermissionGate } from '@/components/PermissionGate';
import { SectionHeader } from '@/components/SectionHeader';
import { ChoiceChips } from '@/components/ShopChips';
import { StatusBadge } from '@/components/StatusBadge';
import { showToast } from '@/components/Toast';
import { Button, Card, Input, KeyboardAvoider, ListRow, Muted, Screen, Title } from '@/components/ui';
import { useEwayBill, useEwayBillAction, type EwayBill } from '@/hooks/use-eway-bills';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  CANCEL_REASONS,
  VEHICLE_REASONS,
  canCancelOnPortal,
  emptyTransport,
  fixBody,
  missingForNumber,
  MISSING_WORDS,
  portalCan,
  portalNumberProblem,
  refusalReasons,
  transportBody,
  validUptoValue,
  vehicleChangeBody,
  type CancelReason,
  type FixForm,
  type MissingField,
  type TransportForm,
  type VehicleForm,
} from '@/lib/eway-bill';
import { formatCurrency, formatDate } from '@/lib/format';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

type Panel = null | 'edit' | 'record' | 'vehicle' | 'cancel';

const dateTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

/**
 * An e-way bill (mobile 3.4, V4). A draft is generated on the GST portal when the shop's connection to it can, and its
 * number from ewaybillgst.gov.in can always be recorded by hand. A bill generated through the portal has its vehicle
 * changed and is cancelled there (within 24 hours). Cancelling asks for the fingerprint again. The server checks every step.
 */
export default function EwayBillScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const query = useEwayBill(id);
  const action = useEwayBillAction();
  const bill = query.data;
  const readOnly = useReadOnlyPlan();
  const canWrite = !readOnly && (hasPermission(user, 'shop:write') || hasPermission(user, 'eway_bill:write'));
  const [panel, setPanel] = useState<Panel>(null);

  async function run(act: Parameters<typeof action.mutateAsync>[0]['action'], done: string) {
    if (!isOnline()) return void Alert.alert('You’re offline', 'Connect to the internet and try again.');
    try {
      await action.mutateAsync({ id, action: act });
      setPanel(null);
      showToast(done);
    } catch (error) {
      Alert.alert('Not done', getApiErrorMessage(error));
    }
  }

  /** Saves what was missing, then records the number. Throws the server's refusal for the panel to show. */
  async function record(number: string, validUpto: string | undefined, fixes: Parameters<typeof action.mutateAsync>[0]['action'] | null) {
    if (fixes) await action.mutateAsync({ id, action: fixes });
    await action.mutateAsync({ id, action: { kind: 'record', ewayBillNumber: number, validUpto } });
    setPanel(null);
    showToast('Number recorded');
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        <KeyboardAvoider>
          <ScrollView keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
            {query.isLoading ? (
              <DetailSkeleton />
            ) : query.isError || !bill ? (
              <ErrorState message={getApiErrorMessage(query.error, 'Could not load the e-way bill.')} onRetry={() => query.refetch()} />
            ) : (
              <>
                <Title>{bill.status === 'DRAFT' ? 'Draft e-way bill' : bill.ewayBillNumber}</Title>
                <View style={styles.badgeRow}>
                  <StatusBadge status={bill.status} />
                </View>
                <Card>
                  <DetailField label="Document" value={`${bill.documentNumber} · ${formatDate(bill.documentDate)}`} />
                  <DetailField label="To" value={[bill.toName, bill.toPlace, bill.toPincode].filter(Boolean).join(', ')} />
                  <DetailField label="From" value={[bill.fromName, bill.fromPlace].filter(Boolean).join(', ')} />
                  <DetailField label="Value" value={formatCurrency(bill.totalValue)} />
                  <DetailField label="Vehicle" value={bill.vehicleNumber ?? 'Not given yet'} />
                  <DetailField label="Distance" value={bill.distanceKm ? `${bill.distanceKm} km` : 'Not given yet'} />
                  {bill.transporterName || bill.transporterGstin ? <DetailField label="Transporter" value={[bill.transporterName, bill.transporterGstin].filter(Boolean).join(' · ')} /> : null}
                  {bill.generatedAt ? <DetailField label="Generated" value={dateTime(bill.generatedAt)} /> : null}
                  {bill.validUpto ? <DetailField label="Valid until" value={dateTime(bill.validUpto)} /> : null}
                  {bill.cancelReason ? <DetailField label="Cancelled because" value={bill.cancelReason} /> : null}
                </Card>
                {bill.invoiceId ? (
                  <Link href={`/invoices/${bill.invoiceId}` as Href} asChild>
                    <ListRow title={`Invoice ${bill.invoice?.invoiceNumber ?? bill.documentNumber}`} />
                  </Link>
                ) : bill.deliveryNoteId ? (
                  <Link href={`/delivery-notes/${bill.deliveryNoteId}` as Href} asChild>
                    <ListRow title={`Delivery ${bill.documentNumber}`} />
                  </Link>
                ) : null}

                <SectionHeader title="Goods" count={bill.items?.length ?? 0} icon="cube-outline" />
                {(bill.items ?? []).map((item) => (
                  <Card key={item.id}>
                    <Text style={styles.strong}>{item.productName}</Text>
                    <Muted>{[`${Number(item.quantity)} ${item.unit}`, item.hsnCode?.trim() ? `HSN ${item.hsnCode}` : 'No HSN code', formatCurrency(item.total)].join(' · ')}</Muted>
                  </Card>
                ))}

                {canWrite ? <Actions bill={bill} panel={panel} setPanel={setPanel} run={run} busy={action.isPending} record={record} /> : null}
                {bill.status !== 'DRAFT' ? <PdfDownloadButton url={`/eway-bills/${bill.id}/pdf`} filename={`eway-bill-${bill.ewayBillNumber}.pdf`} label="Share as PDF" /> : null}
                <View style={styles.bottom} />
              </>
            )}
          </ScrollView>
        </KeyboardAvoider>
      </Screen>
    </PermissionGate>
  );
}

type Act = Parameters<ReturnType<typeof useEwayBillAction>['mutateAsync']>[0]['action'];
type Run = (act: Act, done: string) => Promise<void>;
type RecordNumber = (number: string, validUpto: string | undefined, fixes: Act | null) => Promise<void>;

function Actions({ bill, panel, setPanel, run, busy, record }: { bill: EwayBill; panel: Panel; setPanel: (p: Panel) => void; run: Run; busy: boolean; record: RecordNumber }) {
  const viaPortal = bill.status === 'GENERATED' && !!bill.provider;
  const canGenerate = portalCan(bill.portal, 'generate');

  if (bill.status === 'DRAFT') {
    return (
      <View style={styles.actions}>
        {canGenerate ? (
          <Button
            label="Generate on the GST portal"
            icon="cloud-upload-outline"
            loading={busy}
            onPress={() =>
              confirmAlert('Generate on the GST portal', `Generate this e-way bill for ${bill.portal?.gstin ?? 'your GSTIN'}?${bill.portal?.testOnly ? ' (Test portal: not a real e-way bill.)' : ''}`, [
                { text: 'Back', style: 'cancel' },
                { text: 'Generate', onPress: () => void run({ kind: 'portal-generate' }, 'E-way bill generated') },
              ])
            }
          />
        ) : null}
        <Button
          label="Record the portal’s number"
          icon="create-outline"
          variant={canGenerate || panel === 'record' ? 'secondary' : 'primary'}
          onPress={() => setPanel(panel === 'record' ? null : 'record')}
        />
        {panel === 'record' ? <RecordPanel bill={bill} record={record} busy={busy} /> : null}
        <Button label="Change vehicle or distance" variant="secondary" onPress={() => setPanel(panel === 'edit' ? null : 'edit')} />
        {panel === 'edit' ? <EditPanel bill={bill} run={run} busy={busy} /> : null}
        <Button label="Cancel the draft" variant="danger" onPress={() => setPanel(panel === 'cancel' ? null : 'cancel')} />
        {panel === 'cancel' ? <CancelPanel viaPortal={false} run={run} busy={busy} /> : null}
      </View>
    );
  }
  if (bill.status !== 'GENERATED') return null;
  if (viaPortal) {
    const canChange = portalCan(bill.portal, 'vehicle');
    const inTime = canCancelOnPortal(bill.generatedAt);
    const canCancel = portalCan(bill.portal, 'cancel') && inTime;
    return (
      <View style={styles.actions}>
        {canChange ? (
          <>
            <Button label="Change vehicle" icon="car-outline" variant="secondary" onPress={() => setPanel(panel === 'vehicle' ? null : 'vehicle')} />
            {panel === 'vehicle' ? <VehiclePanel bill={bill} run={run} busy={busy} /> : null}
          </>
        ) : (
          <Muted>Change the vehicle on ewaybillgst.gov.in.</Muted>
        )}
        {canCancel ? (
          <>
            <Button label="Cancel on the GST portal" variant="danger" onPress={() => setPanel(panel === 'cancel' ? null : 'cancel')} />
            {panel === 'cancel' ? <CancelPanel viaPortal run={run} busy={busy} /> : null}
          </>
        ) : (
          <Muted>
            {inTime ? 'Cancel it on ewaybillgst.gov.in, within 24 hours of generating it.' : 'The portal cancels an e-way bill only within 24 hours of generating it.'}
          </Muted>
        )}
      </View>
    );
  }
  return (
    <View style={styles.actions}>
      <Muted>Recorded by hand: cancel it on ewaybillgst.gov.in too.</Muted>
      <Button label="Cancel" variant="danger" onPress={() => setPanel(panel === 'cancel' ? null : 'cancel')} />
      {panel === 'cancel' ? <CancelPanel viaPortal={false} run={run} busy={busy} /> : null}
    </View>
  );
}

/**
 * The portal's own number, typed by hand. What the draft still lacks is asked first, as the server refuses the
 * number without it.
 */
function RecordPanel({ bill, record, busy }: { bill: EwayBill; record: RecordNumber; busy: boolean }) {
  const [number, setNumber] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [fixes, setFixes] = useState<FixForm>({});
  const [refused, setRefused] = useState<{ message: string; reasons: string[] } | null>(null);
  const missing = missingForNumber(bill);
  const numberProblem = portalNumberProblem(number);
  const validUpto = validUptoValue(date, time);
  const fixed = missing.length ? fixBody(bill, missing, fixes) : null;
  const problem = !number ? 'Enter the number from ewaybillgst.gov.in.' : (numberProblem ?? validUpto.problem ?? fixed?.problem ?? null);
  const set = (field: Exclude<MissingField, 'hsn'>, value: string) => setFixes((f) => ({ ...f, [field]: value }));

  async function save() {
    if (problem) return;
    if (!isOnline()) return Alert.alert('You’re offline', 'Connect to the internet and try again.');
    setRefused(null);
    try {
      await record(number.replace(/\s/g, ''), validUpto.value, fixed?.body ? { kind: 'edit', body: fixed.body } : null);
    } catch (error) {
      setRefused({ message: getApiErrorMessage(error, 'The number was not recorded.'), reasons: refusalReasons(error) });
    }
  }

  return (
    <Card>
      <Muted>Generated the bill on ewaybillgst.gov.in? Enter the number it gave.</Muted>
      <Input label="E-way bill number" value={number} keyboardType="number-pad" maxLength={14} onChangeText={setNumber} placeholder="12 digits" />
      <DateField label="Valid until (optional)" value={date} onChange={setDate} />
      {date ? <Input label="Valid until, time" value={time} onChangeText={setTime} placeholder="23:59" maxLength={5} keyboardType="numbers-and-punctuation" /> : null}
      {missing.length ? <Muted>Also needed before it can be recorded:</Muted> : null}
      {missing.map((field) =>
        field === 'hsn' ? (
          (bill.items ?? []).map((item, index) =>
            item.hsnCode?.trim() ? null : (
              <Input
                key={item.id}
                label={`HSN code of ${item.productName}`}
                value={fixes.hsn?.[index] ?? ''}
                keyboardType="number-pad"
                maxLength={8}
                onChangeText={(value) => setFixes((f) => ({ ...f, hsn: { ...f.hsn, [index]: value } }))}
              />
            ),
          )
        ) : (
          <Input
            key={field}
            label={MISSING_WORDS[field]}
            value={fixes[field] ?? ''}
            autoCapitalize="characters"
            keyboardType={field === 'vehicleNumber' || field === 'fromGstin' ? 'default' : 'number-pad'}
            placeholder={field === 'fromStateCode' || field === 'toStateCode' ? '2-digit GST state code' : undefined}
            onChangeText={(value) => set(field, value)}
          />
        ),
      )}
      {number && problem ? <Muted>{problem}</Muted> : null}
      {refused ? (
        <>
          <Text style={styles.refused}>{refused.message}</Text>
          {refused.reasons.map((reason) => (
            <Muted key={reason}>{`• ${reason}`}</Muted>
          ))}
        </>
      ) : null}
      <Button label="Save the number" loading={busy} disabled={!!problem || busy} onPress={() => void save()} />
    </Card>
  );
}

function EditPanel({ bill, run, busy }: { bill: EwayBill; run: Run; busy: boolean }) {
  const [form, setForm] = useState<TransportForm>({
    ...emptyTransport,
    vehicleNumber: bill.vehicleNumber ?? '',
    distanceKm: bill.distanceKm ? String(bill.distanceKm) : '',
    transporterName: bill.transporterName ?? '',
    transporterGstin: bill.transporterGstin ?? '',
  });
  const checked = transportBody(form, bill.vehicleNumber);
  const set = (patch: Partial<TransportForm>) => setForm((f) => ({ ...f, ...patch }));
  return (
    <Card>
      <Input label="Vehicle number" value={form.vehicleNumber} autoCapitalize="characters" placeholder="KA01AB1234" onChangeText={(vehicleNumber) => set({ vehicleNumber })} />
      <Input label="Distance (km)" value={form.distanceKm} keyboardType="number-pad" placeholder="1 to 4000" onChangeText={(distanceKm) => set({ distanceKm })} />
      <Input label="Transporter name (optional)" value={form.transporterName} maxLength={100} onChangeText={(transporterName) => set({ transporterName })} />
      <Input label="Transporter GSTIN (optional)" value={form.transporterGstin} autoCapitalize="characters" maxLength={15} onChangeText={(transporterGstin) => set({ transporterGstin })} />
      {checked.problem ? <Muted>{checked.problem}</Muted> : null}
      <Button
        label="Save changes"
        loading={busy}
        disabled={!checked.body || busy}
        onPress={() => {
          if (!checked.body) return;
          const { transportMode: _mode, ...body } = checked.body;
          void run({ kind: 'edit', body }, 'Draft updated');
        }}
      />
    </Card>
  );
}

function VehiclePanel({ bill, run, busy }: { bill: EwayBill; run: Run; busy: boolean }) {
  const [form, setForm] = useState<VehicleForm>({ vehicleNumber: '', fromPlace: bill.fromPlace ?? '', fromStateCode: bill.fromStateCode ?? '', reason: 'BREAKDOWN', remark: '' });
  const checked = vehicleChangeBody(form);
  const set = (patch: Partial<VehicleForm>) => setForm((f) => ({ ...f, ...patch }));
  return (
    <Card>
      <Input label="New vehicle number" value={form.vehicleNumber} autoCapitalize="characters" placeholder="KA01AB1234" onChangeText={(vehicleNumber) => set({ vehicleNumber })} />
      <Input label="Where the goods are now" value={form.fromPlace} maxLength={50} onChangeText={(fromPlace) => set({ fromPlace })} />
      <Input label="State (2-digit GST code)" value={form.fromStateCode} keyboardType="number-pad" maxLength={2} placeholder="e.g. 33" onChangeText={(fromStateCode) => set({ fromStateCode })} />
      <Muted>Why</Muted>
      <ChoiceChips options={VEHICLE_REASONS.map((r) => ({ ...r }))} value={form.reason} onChange={(reason) => set({ reason })} />
      <Input label="Note" value={form.remark} maxLength={50} placeholder="e.g. Engine trouble" onChangeText={(remark) => set({ remark })} />
      {checked.problem ? <Muted>{checked.problem}</Muted> : null}
      <Button label="Change vehicle on the portal" loading={busy} disabled={!checked.body || busy} onPress={() => checked.body && void run({ kind: 'portal-vehicle', body: checked.body }, 'Vehicle changed')} />
    </Card>
  );
}

function CancelPanel({ viaPortal, run, busy }: { viaPortal: boolean; run: Run; busy: boolean }) {
  const [reason, setReason] = useState<CancelReason>('ORDER_CANCELLED');
  const [remark, setRemark] = useState('');
  const text = remark.trim();
  return (
    <Card>
      {viaPortal ? (
        <>
          <Muted>Why</Muted>
          <ChoiceChips options={CANCEL_REASONS.map((r) => ({ ...r }))} value={reason} onChange={setReason} />
        </>
      ) : null}
      <Input label={viaPortal ? 'Note' : 'Why it is cancelled'} value={remark} maxLength={100} onChangeText={setRemark} placeholder="e.g. Order cancelled by the customer" />
      <Muted>You’ll be asked for your fingerprint.</Muted>
      <Button
        label={viaPortal ? 'Cancel on the GST portal' : 'Cancel the e-way bill'}
        variant="danger"
        loading={busy}
        disabled={!text || busy}
        onPress={() => void run(viaPortal ? { kind: 'portal-cancel', reason, remark: text } : { kind: 'cancel', reason: text }, 'E-way bill cancelled')}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  badgeRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  actions: { gap: spacing.sm, marginTop: spacing.lg, marginBottom: spacing.md },
  bottom: { height: spacing['2xl'] },
  refused: { fontSize: typography.size.base, color: colors.danger },
});
