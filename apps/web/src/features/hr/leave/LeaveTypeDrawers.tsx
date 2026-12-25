import { useRef, useState } from 'react';
import { useAddLeaveType, useSetLeaveRules, type LeaveKind, type LeaveType, type LeaveVersion } from '@/hooks/use-leave';
import { showActionSuccess } from '@/lib/action-feedback';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { formatDate } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, Note } from '../ui/basics';
import { CancelButton, Drawer } from '../ui/dialogs';
import { DateField, SelectField } from '../ui/fields';
import { errorFields, formOf, NEW_RULES, rulesOf, type RulesForm } from './leave-form';
import { comingOf, LEAVE_KINDS, rulesOn } from './leave-text';
import { NameFields, namesWrong, useOpenedType } from './LeaveTypeDialogs';
import { RulesFields } from './RulesFields';

/** The day to begin with: today, or the first day of leave when that lies ahead. */
const dayToStart = (from: string | null) => { const today = companyToday(); return from && from > today ? from : today; };

/** A new type. Only kinds that are not in use, and "Other", of which there can be many. */
export function AddLeaveTypeDrawer({ types, from, onClose }: { types: LeaveType[]; from: string | null; onClose: () => void }) {
  const add = useAddLeaveType();
  const sent = useRef<RequestKey | null>(null);
  const [kind, setKind] = useState<LeaveKind>('OTHER');
  const [{ name, shortName }, setNames] = useState({ name: '', shortName: '' });
  const [validFrom, setValidFrom] = useState(() => dayToStart(from));
  const [form, setForm] = useState(NEW_RULES);
  const [problem, setProblem] = useState(NO_PROBLEM);
  const kinds = LEAVE_KINDS.filter(({ value }) => value === 'OTHER' || !types.some((type) => !type.archived && type.kind === value));

  async function submit() {
    const { rules, wrong } = rulesOf(kind, form);
    const fields = { ...namesWrong(name, shortName), ...wrong };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    const type = { kind, name: name.trim(), shortName: shortName.trim(), ...rules, validFrom };
    sent.current = requestKeyFor(sent.current, type);
    try {
      await add.mutateAsync({ ...type, key: sent.current.key });
      showActionSuccess({ message: 'Leave type added' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['kind', 'name', 'shortName', ...errorFields(kind, form)]));
    }
  }
  return (
    <Drawer
      title="Add leave type"
      busy={add.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={add.isPending} onClick={onClose} /><Button type="submit" busy={add.isPending && 'Saving'}>Add leave type</Button></>}
    >
      <SelectField label="Kind" helper="It cannot change later." value={kind} onChange={(next) => { setKind(next as LeaveKind); setProblem(NO_PROBLEM); }} options={kinds} error={problem.fields.kind} />
      <NameFields name={name} shortName={shortName} errors={problem.fields} onChange={(names) => { setNames((now) => ({ ...now, ...names })); setProblem(NO_PROBLEM); }} />
      <DateField label="First day" helper="The share for the months that are left counts from this day. The waiting time counts from the joining day." value={validFrom} onChange={(day) => { setValidFrom(day); setProblem(NO_PROBLEM); }} error={problem.fields.validFrom} />
      <RulesFields kind={kind} least={null} form={form} errors={problem.fields} onChange={(patch) => { setForm((now) => ({ ...now, ...patch })); setProblem(NO_PROBLEM); }} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Drawer>
  );
}

/** What happens to the changes that are set already when another one is saved for `day`. */
function otherChangesText(coming: LeaveVersion[], day: string) {
  if (coming.some(({ validFrom }) => validFrom === day)) return `This replaces the change that is set for ${formatDate(day)}.`;
  return `Already set: a change from ${coming.map(({ validFrom }) => formatDate(validFrom!)).join(' and from ')}. That stays as it is.`;
}

/** Other rules from a day on. What is typed stands on top of the rules that hold on that day, so another day starts from other rules. */
export function ChangeRulesDrawer({ type: openedWith, from, onClose }: { type: LeaveType; from: string | null; onClose: () => void }) {
  const save = useSetLeaveRules();
  const [validFrom, setValidFrom] = useState(() => dayToStart(from));
  const [typed, setTyped] = useState<Partial<RulesForm>>({});
  const { kind } = openedWith;
  const { record: type, errors, show, clear, refused, banner } = useOpenedType(openedWith, errorFields(kind, { credit: typed.credit ?? rulesOn(openedWith, validFrom).credit }));
  const before = rulesOn(type, validFrom);
  const form = { ...formOf(before), ...typed };
  const coming = comingOf(type);

  async function submit() {
    const { rules, wrong } = rulesOf(kind, form);
    // From a day before its first rules the type starts earlier, also with the same rules.
    const hasStarted = type.versions.some(({ validFrom: first }) => !first || first <= validFrom);
    const isSame = hasStarted && JSON.stringify(rules) === JSON.stringify(rulesOf(kind, formOf(before)).rules);
    show({ fields: wrong, window: isSame ? 'Change at least one rule.' : '' });
    if (isSame || Object.keys(wrong).length > 0) return;
    try {
      await save.mutateAsync({ id: type.id, version: type.version, ...rules, validFrom });
      showActionSuccess({ message: `New rules from ${formatDate(validFrom)}` });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }
  return (
    <Drawer
      title={`Change the rules of ${type.name}`}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save the new rules</Button></>}
    >
      <DateField label="From which day" helper="Days before keep the old rules." value={validFrom} onChange={(day) => { setValidFrom(day); clear(); }} error={errors.validFrom} />
      {coming.length > 0 && <Note icon="info">{otherChangesText(coming, validFrom)}</Note>}
      <RulesFields kind={kind} least={type.least} form={form} before={before} atStart={!from || validFrom <= from} errors={errors} onChange={(patch) => { setTyped((now) => ({ ...now, ...patch })); clear(); }} />
      {banner}
    </Drawer>
  );
}
