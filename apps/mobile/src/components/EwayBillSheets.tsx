import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { TransportFields } from '@/components/forms/TransportFields';
import { ChoiceField, DayField, TextField, TimeField } from '@/components/kit/Fields';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormSheet } from '@/components/kit/FormSheet';
import { SheetText } from '@/components/kit/Sheet';
import { StepSheet } from '@/components/kit/StepSheet';
import { Button } from '@/components/ui';
import { useEditForm } from '@/hooks/use-edit-form';
import { cancelEwayBill, cancelEwayOnPortal, changeEwayVehicle, ewayKeys, patchEwayBill, readEwayBill, recordEwayNumber, useRefreshEwayBills, type EwayBill } from '@/hooks/use-eway-bills';
import type { StepResult, useStep } from '@/hooks/use-step';
import { useTyped } from '@/hooks/use-typed';
import {
  CANCEL_NOTE_MOST, CANCEL_REASONS, ewayTitle, fixBody, fixProblems, hsnField, missingForNumber, MISSING_WORDS, PORTAL_TEXT_MOST, portalNumberProblem, sameTransport, transportChange, transportOf, transportProblems, validUptoValue,
  VEHICLE_REASONS, vehicleChangeBody, vehicleChangeProblems, type CancelReason, type FixForm, type TransportForm, type VehicleForm,
} from '@/lib/eway-bill';
import type { FieldErrors } from '@/lib/errors';
import { cancelledAs, isOnPortal, movedTo, recordedAs } from '@/lib/kit/actions/eway-bill';
import { bothChangedText, type Opened } from '@/lib/kit/edit-rules';
import { rereadRecord } from '@/lib/kit/reread';
import type { StepRules } from '@/lib/kit/step-rules';
import { spacing } from '@/theme';

/** The windows of an e-way bill. Each is there only while it is open. */

type Props = {
  bill: EwayBill;
  step: ReturnType<typeof useStep<EwayBill>>;
  /** Of the action that opened the window (lib/kit/actions/eway-bill). */
  rules: StepRules<EwayBill>;
  onClose: () => void;
};

const NOTHING_DONE: StepResult = { end: 'ignored' };
const under = (group: string, problems: FieldErrors): FieldErrors => Object.fromEntries(Object.entries(problems).map(([name, message]) => [`${group}.${name}`, message]));
const asChoices = <T extends string>(reasons: readonly { value: T; label: string }[]) => reasons.map(({ value, label }) => ({ value, title: label }));

type NumberForm = { number: string; date: string; time: string; fixes: FixForm };

/** The portal's own number, typed by hand. What the draft still lacks is asked for with it, as the server refuses the number without. */
export function EwayNumberSheet({ bill, step, rules, onClose }: Props) {
  const form = useTyped<NumberForm>(() => ({ number: '', date: '', time: '', fixes: {} }));
  const { number, date, time, fixes } = form.values;
  // Once the draft has them, they are no longer asked for: also when only the number was refused.
  const missing = missingForNumber(bill);
  const errors = form.groupErrors('fixes');
  const disabled = step.busy !== null;
  const fix = (name: string) => ({ value: fixes[name] ?? '', onChange: (value: string) => form.set({ fixes: { ...fixes, [name]: value } }), error: errors[name], disabled });

  async function confirm(): Promise<StepResult> {
    const problem = portalNumberProblem(number);
    const wrong = { ...(problem ? { number: problem } : {}), ...under('fixes', fixProblems(bill, missing, fixes)) };
    if (Object.keys(wrong).length > 0) {
      form.mark(wrong);
      return NOTHING_DONE;
    }
    const typed = { number, validUpto: validUptoValue(date, time), fixes: fixBody(bill, missing, fixes) };
    return step.take(bill, { id: 'record-number', rules: { ...rules, stands: recordedAs(number) }, send: (headers) => recordEwayNumber(bill, typed, headers) });
  }

  return (
    <StepSheet title="Record the portal’s number" text="Generated the bill on ewaybillgst.gov.in? Enter the number it gave." isTyped={form.isChanged} looks={form.looks} confirmLabel="Save the number" step={step} onConfirm={confirm} onClose={onClose}>
      <TextField label="E-way bill number" {...form.field('number')} keyboardType="number-pad" maxLength={14} placeholder="12 digits" disabled={disabled} />
      <DayField label="Valid until (optional)" {...form.field('date')} isOptional hint={date ? undefined : 'Left empty: worked out from the distance.'} disabled={disabled} />
      {date ? <TimeField label="Valid until, time" {...form.field('time')} start="23:59" hint="Left empty: the end of that day." disabled={disabled} /> : null}
      {missing.length > 0 ? <SheetText>Also needed before it can be recorded:</SheetText> : null}
      {missing.map((field) => field === 'hsn' ? (bill.items ?? []).map(({ id, productName, hsnCode }, index) => (
        hsnCode?.trim() ? null : <TextField key={id} label={`HSN code of ${productName}`} {...fix(hsnField(index))} keyboardType="number-pad" maxLength={8} />
      )) : (
        <TextField
          key={field}
          label={MISSING_WORDS[field]}
          {...fix(field)}
          autoCapitalize="characters"
          autoCorrect={false}
          keyboardType={field === 'vehicleNumber' || field === 'fromGstin' ? 'default' : 'number-pad'}
          placeholder={field === 'fromStateCode' || field === 'toStateCode' ? '2-digit GST state code' : undefined}
        />
      ))}
    </StepSheet>
  );
}

const LABELS: Record<keyof TransportForm, string> = { vehicleNumber: 'Vehicle number', distanceKm: 'Distance', transporterName: 'Transporter name', transporterGstin: 'Transporter GSTIN' };
const openedTransport = (bill: EwayBill): Opened<TransportForm> => ({ version: bill.updatedAt ?? bill.status, values: transportOf(bill) });

/** Changes how the goods of a draft travel. The server does not compare versions here, so the draft is read before anything is sent. */
export function EwayTransportSheet({ bill, onClose }: Pick<Props, 'bill' | 'onClose'>) {
  const queryClient = useQueryClient();
  const refreshBills = useRefreshEwayBills();
  const { id, shopId } = bill;
  const form = useEditForm<TransportForm>({
    form: `eway-bill-edit:${id}`,
    keepsDraft: false,
    opened: openedTransport(bill),
    read: async () => {
      const now = await rereadRecord(queryClient, ewayKeys.detail(id), () => readEwayBill(id, shopId));
      if (!now) throw new Error('This e-way bill is no longer there.');
      return openedTransport(now);
    },
    askFirst: (clashes) => confirmAction({ title: 'Changed meanwhile', message: `Somebody else has changed this draft.${bothChangedText(clashes, LABELS)} Save yours over it?`, confirmLabel: 'Save mine' }),
    send: ({ typed }) => patchEwayBill(bill, transportChange(typed)),
    what: 'draft',
    saved: 'Draft updated',
    onSaved: () => {
      void queryClient.invalidateQueries({ queryKey: ewayKeys.detail(id) });
      refreshBills();
      onClose();
    },
    labels: LABELS,
    stands: sameTransport,
  });
  return (
    <FormSheet
      title="Change vehicle or distance"
      form={form}
      onClose={onClose}
      foot={
        <View style={styles.foot}>
          <EditFooter {...form.foot} label="Save changes" onSave={() => void form.submit(transportProblems(form.values, bill.vehicleNumber))} />
          <Button label="Back" variant="ghost" onPress={() => void form.close(onClose)} disabled={form.sending} />
        </View>
      }
    >
      <TransportFields field={form.field} />
    </FormSheet>
  );
}

/** Another vehicle for goods that are on their way, on the GST portal. */
export function EwayVehicleSheet({ bill, step, rules, onClose }: Props) {
  const form = useTyped<VehicleForm>(() => ({ vehicleNumber: '', fromPlace: bill.fromPlace ?? '', fromStateCode: bill.fromStateCode ?? '', reason: 'BREAKDOWN', remark: '' }));
  const disabled = step.busy !== null;

  async function confirm(): Promise<StepResult> {
    const wrong = vehicleChangeProblems(form.values, bill.vehicleNumber);
    if (Object.keys(wrong).length > 0) {
      form.mark(wrong);
      return NOTHING_DONE;
    }
    const body = vehicleChangeBody(form.values);
    return step.take(bill, { id: 'change-vehicle', rules: { ...rules, stands: movedTo(body.vehicleNumber) }, send: (headers) => changeEwayVehicle(bill, body, headers) });
  }

  return (
    <StepSheet title="Change vehicle" text={`The GST portal is told which vehicle carries the goods of ${bill.documentNumber} from now on.`} isTyped={form.isChanged} looks={form.looks} confirmLabel="Change vehicle" step={step} onConfirm={confirm} onClose={onClose}>
      <TextField label="New vehicle number" {...form.field('vehicleNumber')} autoCapitalize="characters" autoCorrect={false} placeholder="KA01AB1234" disabled={disabled} />
      <TextField label="Where the goods are now" {...form.field('fromPlace')} maxLength={PORTAL_TEXT_MOST} disabled={disabled} />
      <TextField label="State (2-digit GST code)" {...form.field('fromStateCode')} keyboardType="number-pad" maxLength={2} placeholder="e.g. 33" disabled={disabled} />
      <ChoiceField label="Why" {...form.field('reason')} choices={asChoices(VEHICLE_REASONS)} disabled={disabled} />
      <TextField label="Note" {...form.field('remark')} maxLength={PORTAL_TEXT_MOST} placeholder="e.g. Engine trouble" disabled={disabled} />
    </StepSheet>
  );
}

const PORTAL_TOO = 'Its number was typed here by hand: cancel it on ewaybillgst.gov.in too.';

/** Cancels a draft, or one whose number was typed: the server wants to know why. */
function CancelHere({ bill, step, rules, onClose }: Props) {
  const isLive = bill.generatedAt !== null;
  return (
    <StepSheet
      title={isLive ? `Cancel ${bill.ewayBillNumber}?` : `Cancel the draft of ${bill.documentNumber}?`}
      text="It stays in the list, marked cancelled. You can make another one."
      warning={isLive ? PORTAL_TOO : undefined}
      reason={{ label: 'Why it is cancelled', hint: 'It is kept with the e-way bill.' }}
      isDanger
      confirmLabel={isLive ? 'Cancel e-way bill' : 'Cancel the draft'}
      step={step}
      onConfirm={(reason) => step.take(bill, { id: 'cancel', rules: { ...rules, stands: cancelledAs(reason) }, send: (headers) => cancelEwayBill(bill, reason, headers) })}
      onClose={onClose}
    />
  );
}

/** Takes one back on the GST portal, which has reasons of its own. */
function CancelOnPortal({ bill, step, rules, onClose }: Props) {
  const form = useTyped<{ reason: CancelReason; remark: string }>(() => ({ reason: 'ORDER_CANCELLED', remark: '' }));
  const disabled = step.busy !== null;

  async function confirm(): Promise<StepResult> {
    const body = { reason: form.values.reason, remark: form.values.remark.trim() };
    if (body.remark === '') {
      form.mark({ remark: 'Say why it is cancelled' });
      return NOTHING_DONE;
    }
    return step.take(bill, { id: 'cancel', rules: { ...rules, stands: cancelledAs(body.remark) }, send: (headers) => cancelEwayOnPortal(bill, body, headers) });
  }

  return (
    <StepSheet title={`Cancel ${ewayTitle(bill)} on the GST portal?`} text="The goods may not travel on it any more. It can’t be brought back." isDanger isTyped={form.isChanged} looks={form.looks} confirmLabel="Cancel on the GST portal" step={step} onConfirm={confirm} onClose={onClose}>
      <ChoiceField label="Why" {...form.field('reason')} choices={asChoices(CANCEL_REASONS)} disabled={disabled} />
      <TextField label="Note" {...form.field('remark')} maxLength={CANCEL_NOTE_MOST} placeholder="e.g. Order cancelled by the customer" disabled={disabled} />
    </StepSheet>
  );
}

export function EwayCancelSheet(props: Props) {
  // As it was when the window opened: once it is cancelled the window closes, and does not become the other one.
  const [isThere] = useState(() => isOnPortal(props.bill));
  return isThere ? <CancelOnPortal {...props} /> : <CancelHere {...props} />;
}

const styles = StyleSheet.create({ foot: { gap: spacing.xs } });
