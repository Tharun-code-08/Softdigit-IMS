import { useState } from 'react';
import { HrChoiceField, HrDateField, HrTextField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrLocked } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useReadSinceOpen } from '@/hooks/use-hr-pay-dues';
import { useChangesWait, type usePayParts } from '@/hooks/use-hr-payroll';
import { describeError } from '@/lib/errors';
import { CHANGE_WORDS } from '@/lib/hr/change-words';
import { kindOf, kindsOf, WAGE_GROUPS, type TaxMarks } from '@/lib/hr/pay-part-text';
import type { PartCalc, PartKind, PayPart, WageGroup } from '@/lib/hr/pay-types';
import {
  aboutCode, ADD_START, addedMeanwhile, addProblems, addRequest, archiveRequest, basesOf, CALCS, employeeCountOf, isNewCalc, isOtherPart, kindProblems, kindRequest, kindStart, laterText, PART_NOTES, PART_WORDS, renameRequest, stillHaveText, TYPES, withKind,
  withNewKind, withType, wordsFor, type AddForm, type CalcForm, type KindForm, type LaterLines,
} from '@/lib/hr/part-form';
import { NO_PROBLEM, STILL_SENDING } from '@/lib/hr/save-problem';

/** The windows of the parts that pay can have. The website's PartKindDialog, ArchiveComponentDialog and RenameComponentDialog, and the card "Add a pay part". */
type PartsQuery = ReturnType<typeof usePayParts>;
type SheetProps = { sender: HrSender; onClose: () => void };

/** How an earning is typed for each person. */
function CalcFields({ values, onChange, parts, partId, errors }: { values: CalcForm; onChange: (values: CalcForm) => void; parts: readonly PayPart[]; partId?: string; errors: Record<string, string> }) {
  const { calc, percentOfId } = values;
  return (
    <>
      <SelectField label="Typed as" value={calc} options={CALCS} onChange={(next) => onChange({ calc: next as PartCalc, percentOfId })} error={errors.calc} />
      {calc === 'PERCENT' ? (
        <SelectField label="Percentage of" placeholder="Choose a part" value={percentOfId} options={basesOf(parts, { percentOfId, partId })} onChange={(next) => onChange({ calc, percentOfId: next })} error={errors.percentOfId} />
      ) : null}
    </>
  );
}

/** How an earning counts for the taxes. */
const MarkFields = ({ marks, onChange }: { marks: TaxMarks; onChange: (marks: TaxMarks) => void }) => (
  <>
    <HrYesNoField label={PART_WORDS.countsForPt} value={marks.countsForPt} onChange={(countsForPt) => onChange({ ...marks, countsForPt })} />
    <HrYesNoField label={PART_WORDS.taxable} value={marks.taxable} onChange={(taxable) => onChange({ ...marks, taxable })} />
  </>
);

/** Another part. `hasKinds`: the company has the new payroll. */
export function HrAddPartSheet({ parts, hasKinds, sender, onClose }: SheetProps & { parts: readonly PayPart[]; hasKinds: boolean }) {
  const form = useHrForm<AddForm>({ start: ADD_START, isTakenOnce: true, fields: ['code', 'name', 'kind', 'calc', 'percentOfId'] });
  const [before] = useState(() => new Set(parts.map(({ id }) => id)));
  const { values, problem, unknown } = form;
  const words = wordsFor(hasKinds);
  const isThere = unknown && addedMeanwhile(parts, before, values);
  const isEarning = hasKinds && values.type === 'EARNING';

  async function save() {
    const isSaved = await form.submit(addProblems(values, hasKinds), async () => {
      const sent = await sender.send<PayPart>(['new'], addRequest(values, hasKinds)).catch((error: unknown) => {
        throw aboutCode(error);
      });
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(PART_WORDS.added[words]);
    onClose();
  }

  return (
    <HrFormSheet
      title={PART_WORDS.add[words]}
      // Nothing that is typed would be lost any more.
      form={isThere ? { ...form, problem: NO_PROBLEM, close: async (close) => close() } : form}
      label={PART_WORDS.addLabel[words]}
      disabled={isThere || sender.busy}
      endIsNew={isThere ? 'added' : ''}
      onSave={() => void save()}
      onClose={onClose}
    >
      <HrTextField label="Code" placeholder="BONUS" hint="Up to 20 characters." maxLength={20} autoCapitalize="characters" autoCorrect={false} {...form.field('code')} />
      <HrTextField label="Name" placeholder="Festival bonus" hint="Up to 100 characters." maxLength={100} autoCapitalize="sentences" {...form.field('name')} />
      <HrChoiceField label="Type" choices={TYPES} value={values.type} onChange={(type) => form.set(withType(type))} />
      {hasKinds ? <SelectField label="Kind" placeholder="Choose a kind" value={values.kind} options={kindsOf(values.type)} onChange={(kind) => form.set(withNewKind(kind as PartKind))} error={problem.fields.kind} /> : null}
      {isEarning ? <CalcFields values={values} parts={parts} errors={problem.fields} onChange={(calc) => form.set(calc)} /> : null}
      {isEarning ? <HrYesNoField label={PART_WORDS.reduced} {...form.field('reducedForUnpaid')} /> : null}
      {isEarning && values.marks ? <MarkFields marks={values.marks} onChange={(marks) => form.set({ marks })} /> : null}
      {hasKinds ? null : <HrYesNoField label={PART_WORDS.statutory} {...form.field('isStatutory')} />}
      {isThere ? <HrSheetText tone="info">{PART_NOTES.wasAdded}</HrSheetText> : null}
    </HrFormSheet>
  );
}

/** Says what a part is, and for an earning how it counts for PF and ESI and how it is typed. */
export function HrPartKindSheet({ part: openedWith, query, sender, onClose }: SheetProps & { part: PayPart; query: PartsQuery }) {
  const [part] = useState(openedWith);
  const form = useHrForm<KindForm>({ start: kindStart(part), isTakenOnce: true, fields: ['kind', 'wageGroup', 'calc', 'percentOfId'] });
  const { isFresh, retry } = useReadSinceOpen(query);
  const changesWait = useChangesWait();
  const { values, problem: { fields: errors } } = form;
  const parts = query.data ?? [];
  const isOther = !form.sending && isOtherPart(part, parts.find(({ id }) => id === part.id));
  const isOnlyOwners = part.onlyOwner === true;
  const isEarning = part.type === 'EARNING' && !isOnlyOwners;
  const groups = kindOf(values.kind)?.groups ?? [];

  async function save() {
    const isSaved = await form.submit(kindProblems(values), async () => {
      const sent = await sender.send<PayPart>([part.id], kindRequest(part, values));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(PART_WORDS.kindSaved);
    onClose();
  }

  return (
    <HrFormSheet title={`What ${part.name} is`} subtitle={`Code ${part.code}`} form={isOther ? { ...form, problem: NO_PROBLEM } : form} label="Save" disabled={isOnlyOwners || isOther || !isFresh || sender.busy} endIsNew={isOther ? 'other' : ''} onSave={() => void save()} onClose={onClose}>
      {isOnlyOwners ? <HrLocked>{CHANGE_WORDS.onlyOwnerForAll}</HrLocked> : (
        <SelectField
          label="Kind"
          placeholder="Choose a kind"
          value={values.kind}
          options={kindsOf(part.type)}
          onChange={(kind) => form.set(withKind(part, kind as PartKind))}
          hint={values.kind === 'OLD_STATUTORY' ? PART_WORDS.oldStatutory : undefined}
          error={errors.kind}
        />
      )}
      {groups.length > 1 && !isOnlyOwners ? (
        <SelectField label="Counts for PF and ESI" value={values.wageGroup} options={groups.map((value) => ({ value, label: WAGE_GROUPS[value] }))} onChange={(group) => form.set({ wageGroup: group as WageGroup })} hint={PART_WORDS.accountant} error={errors.wageGroup} />
      ) : null}
      {groups.length === 1 ? <HrSheetText>{groups[0] === 'NEVER' ? PART_WORDS.never : PART_WORDS.inFull}</HrSheetText> : null}
      {isEarning ? <CalcFields values={values} parts={parts} partId={part.id} errors={errors} onChange={(calc) => form.set(calc)} /> : null}
      {changesWait && isNewCalc(part, values) ? <HrSheetText tone="info">{CHANGE_WORDS.partEnds}</HrSheetText> : null}
      {isEarning ? <HrYesNoField label={PART_WORDS.reduced} {...form.field('reducedForUnpaid')} /> : null}
      {isEarning && values.marks ? <MarkFields marks={values.marks} onChange={(marks) => form.set({ marks })} /> : null}
      {isOther ? <HrSheetText tone="warning">{form.unknown ? `${PART_NOTES.changed} ${PART_NOTES.mayBeOwn}` : PART_NOTES.changed}</HrSheetText> : null}
      {retry ? <StaleNotice message="Could not look whether this is still so." onRetry={retry} /> : null}
    </HrFormSheet>
  );
}

/** Another name. The code stays, because old payslips are found by it. */
export function HrRenamePartSheet({ part, sender, onClose }: SheetProps & { part: PayPart }) {
  const form = useHrForm({ start: { name: part.name }, isTakenOnce: true });
  const name = form.values.name.trim();

  async function save() {
    if (name === part.name) return onClose();
    const isSaved = await form.submit(name ? {} : { name: 'Type a name' }, async () => {
      const sent = await sender.send<PayPart>([part.id], renameRequest(part, name));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(PART_WORDS.renamed);
    onClose();
  }

  return (
    <HrFormSheet title={`Rename ${part.name}`} subtitle={`Code ${part.code}. ${PART_WORDS.codeStays}`} form={form} label="Save" disabled={sender.busy} onSave={() => void save()} onClose={onClose}>
      <HrTextField label="Name" hint="Up to 100 characters." maxLength={100} {...form.field('name')} />
      <HrSheetText>{PART_WORDS.rename}</HrSheetText>
    </HrFormSheet>
  );
}

/** Asks for the last day of a part that people still have, then archives it and ends their pay lines. `employeeCount`: of the refusal that opened this window. */
export function HrArchivePartSheet({ part, employeeCount, sender, onClose }: SheetProps & { part: PayPart; employeeCount: number | null }) {
  const form = useHrForm({ start: { lastDay: '' }, isTakenOnce: true });
  const { lastDay } = form.values;
  const [refused, setRefused] = useState<LaterLines | null>(null);
  const later = refused?.lastDay === lastDay ? refused : null;

  async function save() {
    const answer: { asks: LaterLines | null } = { asks: null };
    const isSaved = await form.submit(lastDay ? {} : { lastDay: 'Choose the last day it is paid' }, async () => {
      try {
        const sent = await sender.send<PayPart>([part.id], archiveRequest(part, lastDay, later));
        if (!sent) return STILL_SENDING;
      } catch (error) {
        if (describeError(error).code !== 'LATER_PAY_LINES') throw error;
        answer.asks = { lastDay, employeeCount: employeeCountOf(error) };
      }
    });
    if (answer.asks) setRefused(answer.asks);
    else if (isSaved) {
      showToast(PART_WORDS.archived);
      onClose();
    }
  }

  return (
    <HrFormSheet title={`Archive ${part.name}`} subtitle={stillHaveText(employeeCount)} form={form} label={later ? 'Archive anyway' : 'Archive'} danger disabled={sender.busy} endIsNew={later ? later.lastDay : ''} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{PART_WORDS.archive}</HrSheetText>
      <HrDateField label="Last day it is paid" {...form.field('lastDay')} />
      {later ? <HrSheetText tone="warning">{laterText(later)}</HrSheetText> : null}
    </HrFormSheet>
  );
}
