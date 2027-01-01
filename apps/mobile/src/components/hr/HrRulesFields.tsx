import { HrCheckList } from '@/components/hr/HrCheckList';
import { HrChoiceField, HrTextField, HrYesNoField } from '@/components/hr/HrFields';
import { HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { EMPLOYMENT_TYPES } from '@/lib/hr/employee-status';
import { openFields, type RulesForm } from '@/lib/hr/leave-form';
import { CREDITS, JOINING } from '@/lib/hr/leave-text';
import { FIXED, hasBalance, isByLaw, LATER_THAN_LAW, leastText, monthlyText, RULES_TEXT, WAITING_TIMES } from '@/lib/hr/leave-type-text';
import type { ForWhom, LeaveCredit, LeaveKind, LeaveLeast, LeaveRules } from '@/lib/hr/leave-types';

/** The name of a leave type, and the short one. */
export function HrTypeNameFields({ name, shortName, errors, onChange }: { name: string; shortName: string; errors: Record<string, string>; onChange: (names: { name?: string; shortName?: string }) => void }) {
  return (
    <>
      <HrTextField label="Name" placeholder="Marriage leave" autoComplete="off" maxLength={60} value={name} onChange={(next) => onChange({ name: next })} error={errors.name} />
      <HrTextField label="Short name" placeholder="Marriage" hint="It stands at the top of tables." autoComplete="off" maxLength={20} value={shortName} onChange={(next) => onChange({ shortName: next })} error={errors.shortName} />
    </>
  );
}

type Props = {
  kind: LeaveKind;
  /** What the law gives at least. */
  least: LeaveLeast | null;
  form: RulesForm;
  /** The rules that hold until the new ones start. A new type has none. */
  before?: LeaveRules;
  /** They hold from the first day of leave on. */
  atStart?: boolean;
  errors: Record<string, string>;
  onChange: (patch: Partial<RulesForm>) => void;
};

/** The rules of a leave type: only what its kind leaves open. */
export function HrRulesFields({ kind, least, form, before, atStart = false, errors, onChange }: Props) {
  const open = openFields(kind, form);
  const isMonthly = open.includes('credit') && form.credit === 'MONTHLY';
  const fixed = FIXED[kind];
  const isNewCredit = before !== undefined && before.credit !== form.credit;
  const isNewNumber = Boolean(before?.days) && before?.days !== Number(form.days);
  return (
    <>
      {least ? <HrText tone="muted">{leastText(least)}</HrText> : null}
      {fixed ? <HrText tone="muted">{fixed}</HrText> : null}
      {open.includes('credit') ? (
        <SelectField
          label="How the days are given"
          value={form.credit}
          onChange={(credit) => onChange({ credit: credit as LeaveCredit })}
          options={CREDITS.filter(({ value }) => value !== 'NONE' || !isByLaw(kind))}
          hint={isNewCredit ? RULES_TEXT.credit : undefined}
          error={errors.credit}
        />
      ) : null}
      {isMonthly && isByLaw(kind) && kind !== 'EARNED' ? <HrSheetText tone="warning">{LATER_THAN_LAW}</HrSheetText> : null}
      {isMonthly && kind === 'EARNED' && before?.credit !== 'MONTHLY' ? <HrSheetText tone="info">{monthlyText(least, atStart)}</HrSheetText> : null}
      {open.includes('days') ? (
        <HrTextField label="Days a year" keyboardType="decimal-pad" autoComplete="off" value={form.days} onChange={(days) => onChange({ days })} hint={isNewNumber ? RULES_TEXT.days : undefined} error={errors.days} />
      ) : null}
      {open.includes('afterMonths') ? <SelectField label="Waiting time from the joining day" value={String(form.afterMonths)} onChange={(months) => onChange({ afterMonths: Number(months) })} options={WAITING_TIMES} error={errors.afterMonths} /> : null}
      {open.includes('joining') ? <SelectField label="Who joins during the leave year gets" value={form.joining} onChange={(joining) => onChange({ joining: joining as LeaveRules['joining'] })} options={[...JOINING]} /> : null}
      {open.includes('carryOver') ? (
        <>
          <HrYesNoField label="Everything that is left goes into the next leave year" value={form.noLimit} onChange={(noLimit) => onChange({ noLimit })} />
          {form.noLimit ? null : <HrTextField label="Days that go into the next leave year, at most" keyboardType="number-pad" autoComplete="off" hint={RULES_TEXT.carryOver} value={form.carryOver} onChange={(carryOver) => onChange({ carryOver })} error={errors.carryOver} />}
        </>
      ) : null}
      <HrYesNoField label="Half days are possible" value={form.halfDays} onChange={(halfDays) => onChange({ halfDays })} />
      {open.includes('onlyHr') ? <HrYesNoField label="Only HR records it. Nobody can ask for it" value={form.onlyHr} onChange={(onlyHr) => onChange({ onlyHr })} /> : null}
      {open.includes('forWhom') ? (
        <>
          <HrChoiceField label="For whom" value={form.onlySome ? 'SOME' : 'ALL'} onChange={(who) => onChange({ onlySome: who === 'SOME' })} choices={[{ value: 'ALL', title: 'Everybody' }, { value: 'SOME', title: 'Only some' }]} />
          {form.onlySome ? <HrCheckList label="For whom" options={EMPLOYMENT_TYPES.map(({ value, label }) => ({ value, text: label }))} value={form.forWhom} onChange={(forWhom) => onChange({ forWhom: forWhom as ForWhom[] })} error={errors.forWhom} /> : null}
        </>
      ) : null}
      <HrText tone="muted">{`${RULES_TEXT.counts}${before && hasBalance(kind) ? ` ${RULES_TEXT.stays}` : ''}`}</HrText>
    </>
  );
}
