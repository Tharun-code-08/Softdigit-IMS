import { HrChoiceField, HrDateField, HrReasonField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrOtherProblems } from '@/components/hr/HrPaySheets';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import type { HrRequest } from '@/lib/hr/answer-request';
import { companyToday } from '@/lib/hr/clock';
import {
  COVER_WORDS, esiAsked, esiRequest, FACT_WORDS, factProblems, factsFormOf, factsRequest, FIRST_FACT_DAY, isPaidHere, NOTHING_DECIDED, notPaidOptions, pfAsked, pfRequest, startMonth, type CoverForm, type FactsForm,
} from '@/lib/hr/cover-form';
import type { EmployeePay, PayFacts } from '@/lib/hr/employee-pay-types';
import { DISABILITY_HELP, ESI_CHOICES, PF_CHOICES, PF_CHOICES_ASKING_BEFORE, PF_SIDES } from '@/lib/hr/salary-text';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/**
 * Deciding about PF and ESI of a person, and their facts. Each window works on the pay as it was when it opened and sends that version:
 * once somebody else has decided, it can only be closed, as what there is now stands on the page. The website's salary/CoverDialogs and FactsCard.
 */
type Props = {
  person: { id: string; name: string };
  version: number;
  /** The months that can be chosen. */
  months: readonly string[];
  sender: HrSender;
  onClose: () => void;
};
/** `asked`: the month that the page is about before the start, or ''. */
type CoverProps = Props & { asked: string };

/** Sends one decision, says that it is made, and closes the window. */
async function decide({ person, sender, onClose }: Pick<Props, 'person' | 'sender' | 'onClose'>, request: HrRequest, done: string): Promise<string | void> {
  if (!(await sender.send<unknown>([person.id], request))) return STILL_SENDING;
  showToast(done);
  onClose();
}

function MonthField({ month, months, why, error, onChange }: { month: string; months: readonly string[]; /** What is asked about this month. */ why: string | undefined; error?: string; onChange: (month: string) => void }) {
  return (
    <>
      <HrMonthChoice label="From which month" value={month} months={months} onChange={onChange} error={error} />
      {month && month < companyToday().slice(0, 7) ? <HrSheetText tone="info">{COVER_WORDS.earlierMonths}</HrSheetText> : null}
      {why ? <HrSheetText>{why}</HrSheetText> : null}
    </>
  );
}

export function HrPfSheet({ pf, ...props }: CoverProps & { pf: NonNullable<EmployeePay['pf']> }) {
  const { person, version, months, asked, onClose } = props;
  const form = useHrForm<CoverForm>({ start: NOTHING_DECIDED, isTakenOnce: true, names: { employeeOn: 'sides', employerOn: 'sides' } });
  const { values, problem: { fields } } = form;
  const { month, asking, cover, sides, asksSides, needsSigns, wrong } = pfAsked(pf, values, startMonth(months, pf.open, asked, companyToday()));
  const save = () => form.submit(wrong, () => decide(props, pfRequest(person.id, { month, cover, sides }, values.reason, version), COVER_WORDS.pfDone));
  return (
    <HrFormSheet title="PF" subtitle={person.name} form={form} label="Save" disabled={form.changed !== null} onSave={() => void save()} onClose={onClose}>
      <MonthField month={month} months={months} why={asking?.why} error={fields.month} onChange={(next) => form.set({ month: next })} />
      <HrChoiceField label="In PF or not" choices={asking?.asksBefore ? PF_CHOICES_ASKING_BEFORE : PF_CHOICES} value={cover} onChange={(next) => form.set({ cover: next })} error={fields.cover} />
      {asksSides ? (
        <>
          <HrChoiceField label={COVER_WORDS.sides} choices={PF_SIDES.map(({ value, label }) => ({ value, title: label }))} value={sides} onChange={(next) => form.set({ sides: next })} error={fields.sides} />
          {needsSigns ? <HrSheetText tone="info">{COVER_WORDS.bothSign}</HrSheetText> : null}
        </>
      ) : null}
      <HrSheetText>{COVER_WORDS.notHere}</HrSheetText>
      <HrReasonField hint={`${COVER_WORDS.pfReason} ${COVER_WORDS.whoReads}`} {...form.field('reason')} />
      <HrOtherProblems fields={fields} drawn={['month', 'cover', 'reason', ...(asksSides ? ['sides'] : [])]} />
    </HrFormSheet>
  );
}

export function HrEsiSheet({ esi, ...props }: CoverProps & { esi: NonNullable<EmployeePay['esi']> }) {
  const { person, version, months, asked, onClose } = props;
  const form = useHrForm<CoverForm>({ start: NOTHING_DECIDED, isTakenOnce: true, fields: ['month', 'cover', 'reason'] });
  const { values, problem: { fields } } = form;
  const { month, asking, cover, wrong } = esiAsked(esi, values, startMonth(months, esi.open, asked, companyToday()));
  const save = () => form.submit(wrong, () => decide(props, esiRequest(person.id, { month, cover }, values.reason, version), COVER_WORDS.esiDone));
  return (
    <HrFormSheet title="ESI" subtitle={person.name} form={form} label="Save" disabled={form.changed !== null} onSave={() => void save()} onClose={onClose}>
      <MonthField month={month} months={months} why={asking?.why} error={fields.month} onChange={(next) => form.set({ month: next })} />
      <HrChoiceField label="In ESI or not" choices={ESI_CHOICES} value={cover} onChange={(next) => form.set({ cover: next })} error={fields.cover} />
      <HrReasonField hint={`${COVER_WORDS.esiReason} ${COVER_WORDS.whoReads}`} {...form.field('reason')} />
    </HrFormSheet>
  );
}

export function HrFactsSheet({ facts, ...props }: Props & { facts: PayFacts }) {
  const { person, version, months, onClose } = props;
  const form = useHrForm<FactsForm>({ start: factsFormOf(facts), isTakenOnce: true });
  const { values } = form;
  const save = () => form.submit(factProblems(values), () => decide(props, factsRequest(person.id, values, facts, version), FACT_WORDS.done));
  return (
    <HrFormSheet title={FACT_WORDS.title} subtitle={person.name} form={form} label="Save" disabled={form.changed !== null} onSave={() => void save()} onClose={onClose}>
      <HrDateField label="Disability from" min={FIRST_FACT_DAY} isOptional hint={DISABILITY_HELP} {...form.field('disabilityFrom')} />
      <SelectField label={FACT_WORDS.notPaid} options={notPaidOptions(months, facts.notPaidFrom)} {...form.field('notPaidFrom')} />
      {isPaidHere(values) ? null : (
        <>
          <HrSheetText tone="info">{FACT_WORDS.asksNothing}</HrSheetText>
          <HrReasonField hint={COVER_WORDS.whoReads} {...form.field('notPaidReason')} />
        </>
      )}
      {/* An older server does not know it. */}
      {facts.ptFreeReason !== undefined ? <HrYesNoField label={FACT_WORDS.free} {...form.field('isFree')} /> : null}
      {values.isFree ? <HrReasonField label={FACT_WORDS.whyFree} hint={FACT_WORDS.freeHelp} {...form.field('ptFreeReason')} /> : null}
      <HrOtherProblems fields={form.problem.fields} drawn={['disabilityFrom', 'notPaidFrom', ...(isPaidHere(values) ? [] : ['notPaidReason']), ...(values.isFree ? ['ptFreeReason'] : [])]} />
    </HrFormSheet>
  );
}
