import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { HrDateField, HrMoneyField, HrReasonField } from '@/components/hr/HrFields';
import { HrFormPage } from '@/components/hr/HrForm';
import { HrLocked } from '@/components/hr/HrParts';
import { HrMoneyAccountField, HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrOtherProblems } from '@/components/hr/HrPaySheets';
import { HrPersonField } from '@/components/hr/HrPeople';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrMoneyAccount } from '@/hooks/use-hr-money-account';
import { useAdvanceLimits, useSentTries } from '@/hooks/use-hr-pay-owed';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { getApiErrorMessage } from '@/lib/api-error';
import { companyToday } from '@/lib/hr/clock';
import { PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { advanceOf, advanceProblems, FIRST_ADVANCE_DAY, firstCutOf, giveQuestion, giveRequest, limitsText, newAdvance, OWED_WORDS, planned, type AdvanceForm } from '@/lib/hr/owed-steps';
import type { NewAdvance, OwedEntry } from '@/lib/hr/owed-types';
import { isHiddenNow } from '@/lib/hr/pay-hidden';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { spacing } from '@/theme';

/** One advance at a time is sent from here. */
const THIS = 'give-advance';
const FIELDS = ['person', 'amount', 'givenOn', 'monthlyCut', 'firstCut', 'booksAccountId', 'reason'];

/** Writes down an advance that somebody was given. The server says how much it may be, and checks it again. The website's payroll/owed/GiveAdvanceDialog. */
export function HrGiveAdvance() {
  const { readOnly } = usePayRights();
  const sender = useHrSender(PAYROLL_CHANGES);
  const tries = useSentTries();
  const form = useHrForm<AdvanceForm>({ start: newAdvance(companyToday()), isTakenOnce: true, fields: FIELDS, names: { employeeId: 'person' } });
  const { values, problem: { fields: errors } } = form;
  const { person } = values;
  const query = useAdvanceLimits(person?.id ?? '', values.givenOn);
  // A failed refresh keeps them, so that what got no answer can be sent again. Hidden meanwhile, nothing of the pay stays.
  const isRefused = query.isLoadingError || isHiddenNow(query.error);
  const limits = person && !isRefused ? query.data : undefined;
  const firstCut = firstCutOf(limits, values.firstCut);
  const plan = planned(values, limits, firstCut);
  const account = useHrMoneyAccount({ how: 'ANY', date: values.givenOn, isNeeded: limits?.inBooks === true });
  // Those of the day before stay on the screen while the ones of another day are on their way, and nothing is sent by them.
  const isReady = !person || (limits !== undefined && !query.isPlaceholderData && account.isReady);

  /** What was asked about, as it was then. */
  const [asking, setAsking] = useState<({ content: NewAdvance } & ReturnType<typeof giveQuestion>) | null>(null);

  function save() {
    const content = advanceOf(values, firstCut, account.sent);
    const wrong = { ...advanceProblems(values, firstCut), ...account.wrong };
    // The same once more after a lost answer is one advance, and needs no question.
    if (Object.keys(wrong).length > 0 || tries.isLost(content)) void send(content, wrong);
    else setAsking({ content, ...giveQuestion(values, plan, tries.hasLost) });
  }
  async function send(content: NewAdvance, wrong: Record<string, string> = {}) {
    setAsking(null);
    const isSaved = await form.submit(wrong, async () => {
      if (!(await tries.send(content, (key) => sender.send<OwedEntry>([THIS], giveRequest(content, key))))) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(`Advance written down for ${person?.name ?? ''}`);
    form.leave(() => router.back());
  }

  return (
    <HrFormPage form={form} label="Save" disabled={readOnly || !isReady || sender.busy} onSave={save}>
      <View style={styles.form}>
        {readOnly ? <HrLocked>Your workspace is read-only, so no advance can be written down.</HrLocked> : null}
        <HrPersonField label="Person" {...form.field('person')} />
        {person && isRefused ? <StaleNotice message={getApiErrorMessage(query.error, 'The limits could not be loaded.')} onRetry={() => void query.refetch()} /> : null}
        {limits ? <HrSheetText tone="info">{limitsText(limits)}</HrSheetText> : null}
        <HrMoneyField label="Amount" {...form.field('amount')} />
        <HrDateField label="Given on" min={FIRST_ADVANCE_DAY} max={companyToday()} hint={OWED_WORDS.givenOnHelp} {...form.field('givenOn')} />
        <HrMoneyField label="A month" hint={OWED_WORDS.cutHelp} {...form.field('monthlyCut')} />
        {limits && limits.firstCuts.length === 0 ? <HrSheetText tone="warning">{OWED_WORDS.noMonth}</HrSheetText> : null}
        {limits ? <HrMonthChoice label={OWED_WORDS.firstCut} months={limits.firstCuts} value={firstCut} onChange={(month) => form.set({ firstCut: month })} error={errors.firstCut} /> : null}
        {plan ? <HrSheetText tone="info">{plan}</HrSheetText> : null}
        <HrMoneyAccountField account={account} hint={OWED_WORDS.inBooks} error={errors.booksAccountId} />
        <HrReasonField hint={OWED_WORDS.whoReads} {...form.field('reason')} />
        <HrOtherProblems fields={errors} drawn={FIELDS.filter((name) => (name === 'firstCut' ? limits !== undefined : name !== 'booksAccountId' || account.isAsked))} />
        <HrSheetText>{OWED_WORDS.payYourself}</HrSheetText>
      </View>
      {asking ? (
        <HrSheet
          title={asking.title}
          onClose={() => setAsking(null)}
          footer={
            <>
              <Button label="Go back" variant="secondary" size="sm" onPress={() => setAsking(null)} />
              <Button label={asking.label} size="sm" onPress={() => void send(asking.content)} />
            </>
          }
        >
          {asking.warning ? <HrSheetText tone="warning">{asking.warning}</HrSheetText> : null}
          {asking.follows.map((text) => <HrSheetText key={text}>{text}</HrSheetText>)}
        </HrSheet>
      ) : null}
    </HrFormPage>
  );
}

const styles = StyleSheet.create({ form: { gap: spacing.sm } });
