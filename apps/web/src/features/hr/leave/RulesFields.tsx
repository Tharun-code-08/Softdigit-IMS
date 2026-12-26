import type { EmploymentType } from '@/hooks/use-employee-job';
import type { LeaveCredit, LeaveKind, LeaveRules, LeaveType } from '@/hooks/use-leave';
import { EMPLOYMENT_TYPES } from '../employees/employee-status';
import { Banner, Note } from '../ui/basics';
import { Checkbox, ChoiceCards, SelectField, TextField } from '../ui/fields';
import { openFields, type RulesForm } from './leave-form';
import { afterText, CREDITS, daysText, hasBalance, isByLaw, JOINING, LATER_THAN_LAW } from './leave-text';

const MONTHS = Array.from({ length: 13 }, (_, months) => ({ value: String(months), label: afterText(months).replace(/^./, (letter) => letter.toUpperCase()) }));

/** What the law gives at least, in one sentence. */
const leastText = ({ days, afterMonths, carryOver }: NonNullable<LeaveType['least']>) =>
  `The law gives at least ${daysText(days)} a year, ${afterText(afterMonths)}${carryOver ? `, and lets people save up ${daysText(carryOver)}` : ''}.`;
/** What is fixed for a kind that has few fields. */
const FIXED: Partial<Record<LeaveKind, string>> = {
  DAY_OFF_OWED: 'HR adds each day by hand, with a day until which it must be given. It does not lapse.',
  MATERNITY: 'Only HR records it, and its days are not counted.',
  UNPAID: 'Its days are not counted.',
};

type Props = { kind: LeaveKind; least: LeaveType['least']; form: RulesForm; before?: LeaveRules; atStart?: boolean; errors: Record<string, string>; onChange: (patch: Partial<RulesForm>) => void };

/** The rules of a leave type. `before`: those that hold until the new ones start; a new type has none. `atStart`: they hold from the first day of leave on. */
export function RulesFields({ kind, least, form, before, atStart, errors, onChange }: Props) {
  const open = openFields(kind, form);
  const isMonthly = open.includes('credit') && form.credit === 'MONTHLY';
  const tick = (type: EmploymentType, on: boolean) => onChange({ forWhom: on ? [...form.forWhom, type] : form.forWhom.filter((one) => one !== type) });
  return (
    <>
      {least && <Note icon="info">{leastText(least)}</Note>}
      {FIXED[kind] && <Note icon="info">{FIXED[kind]}</Note>}
      {open.includes('credit') && (
        <SelectField
          label="How the days are given"
          value={form.credit}
          onChange={(credit) => onChange({ credit: credit as LeaveCredit })}
          options={CREDITS.filter(({ value }) => value !== 'NONE' || !isByLaw(kind))}
          helper={before && before.credit !== form.credit ? 'Once leave has started, this can change only on the first day of a leave year.' : undefined}
          error={errors.credit}
        />
      )}
      {isMonthly && isByLaw(kind) && kind !== 'EARNED' && <Banner tone="warning" title={LATER_THAN_LAW} />}
      {isMonthly && kind === 'EARNED' && before?.credit !== 'MONTHLY' && (
        <Banner tone="info" title="By the month there is no waiting time" message={atStart && least ? `Whoever has not had ${least.afterMonths} months here yet needs the months so far in the opening balance.` : undefined} />
      )}
      {open.includes('days') && (
        <TextField
          label="Days a year"
          inputMode="decimal"
          autoComplete="off"
          value={form.days}
          onChange={(days) => onChange({ days })}
          helper={before?.days && before.days !== Number(form.days) ? 'People who already have the days of this leave year keep them. The new number comes with the next credit.' : undefined}
          error={errors.days}
        />
      )}
      {open.includes('afterMonths') && <SelectField label="Waiting time from the joining day" value={String(form.afterMonths)} onChange={(months) => onChange({ afterMonths: Number(months) })} options={MONTHS} error={errors.afterMonths} />}
      {open.includes('joining') && <SelectField label="Who joins during the leave year gets" value={form.joining} onChange={(joining) => onChange({ joining: joining as LeaveRules['joining'] })} options={JOINING} />}
      {open.includes('carryOver') && (
        <>
          <Checkbox showLabel label="Everything that is left goes into the next leave year" checked={form.noLimit} onChange={(noLimit) => onChange({ noLimit })} />
          {!form.noLimit && <TextField label="Days that go into the next leave year, at most" inputMode="numeric" autoComplete="off" helper="0: what is left at the end of the year lapses." value={form.carryOver} onChange={(carryOver) => onChange({ carryOver })} error={errors.carryOver} />}
        </>
      )}
      <Checkbox showLabel label="Half days are possible" checked={form.halfDays} onChange={(halfDays) => onChange({ halfDays })} />
      {open.includes('onlyHr') && <Checkbox showLabel label="Only HR records it. Nobody can ask for it" checked={form.onlyHr} onChange={(onlyHr) => onChange({ onlyHr })} />}
      {open.includes('forWhom') && (
        <>
          <ChoiceCards legend="For whom" quietLegend columns={2} value={form.onlySome ? 'SOME' : 'ALL'} onChange={(who) => onChange({ onlySome: who === 'SOME' })} choices={[{ value: 'ALL', title: 'Everybody' }, { value: 'SOME', title: 'Only some' }]} />
          {form.onlySome && (
            <div role="group" aria-label="For whom" className="flex flex-col gap-3">
              {EMPLOYMENT_TYPES.map(({ value, label }) => <Checkbox key={value} showLabel label={label} checked={form.forWhom.includes(value as EmploymentType)} onChange={(on) => tick(value as EmploymentType, on)} />)}
              {errors.forWhom && <p role="alert" className="hr-foot text-hr-danger">{errors.forWhom}</p>}
            </div>
          )}
        </>
      )}
      <Note icon="info">Half days and who may ask count for leave recorded from now on.{before && hasBalance(kind) ? ' Days that were given stay. Yearly days follow the rules of their own day.' : ''}</Note>
    </>
  );
}
