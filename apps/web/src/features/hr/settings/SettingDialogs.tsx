import { useRef, useState, type ReactNode } from 'react';
import { refusalCode, useHrContacts, useHrSettings, useSetHrSetting, useTakeBackHrSetting, type HrSetting, type HrSettingLine, type HrSettingValue, type PermissionLimits, type UnansweredDays } from '@/hooks/use-hr-settings';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate } from '../data/dates';
import { unfinishedInputs } from '../employees/typed-inputs';
import { companyToday } from '../payroll/payroll-format';
import { FIRST_PAY_MONTH, firstMonths, PAY_DAYS } from '../payroll/setup/setup-text';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Confirm, Modal } from '../ui/dialogs';
import { ChoiceCards, SelectField, TextArea, TextField, type Choice, type Option } from '../ui/fields';
import { Loaded } from '../ui/page';
import { ACCEPT_WARNING, APPROVAL_CHOICES, closeFirstMonths, contactOptions, DAYS_CHOICES, DECIDES_CHOICES, FACE_CHOICES, FORGOTTEN_CHOICES, LATE_CHOICES, LEAVE_YEAR_STARTS, leaveFirstDays, MOST_PERMISSION, MOST_UNANSWERED, NEW_PHONE_CHOICES, NOT_ENOUGH_CHOICES, ONE_DAY_CHOICES, SETTINGS, THE_OWNER, UNANSWERED_FIELDS, type DaysFrom, type FaceCheck, type ForgottenCheckOut, type NewPhone, type NotEnoughLeave, type OneDayPay, type PayApproval, type WhoDecides, type YesNo } from './settings-text';

export type SettingDialogProps = { setting: HrSetting; onClose: () => void };

/** Saving one setting: what is wrong, and what is sent. The version is the one this window was opened with. */
function useSettingForm({ key, version }: HrSetting, onClose: () => void) {
  const save = useSetHrSetting();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [opened] = useState(version);
  const [isOld, setIsOld] = useState(false);

  async function submit(change: { value: HrSettingValue; from: string }, found: Record<string, string>, fields: string[]) {
    const wrong = { ...found, ...(!reason.trim() && { reason: 'Write why.' }) };
    setProblem({ fields: wrong, window: '' });
    if (Object.keys(wrong).length > 0) return;
    try {
      await save.mutateAsync({ key, ...change, reason: reason.trim(), version: opened });
      showActionSuccess({ message: 'Setting saved' });
      onClose();
    } catch (err: unknown) {
      setIsOld(refusalCode(err) === 'CHANGED_MEANWHILE');
      setProblem(saveProblem(err, [...fields, 'reason']));
    }
  }
  return { busy: save.isPending, reason, setReason, problem, isOld, submit };
}

function SettingWindow({ setting, form, isReady = true, onClose, onSubmit, children }: { setting: HrSetting; form: ReturnType<typeof useSettingForm>; isReady?: boolean; onClose: () => void; onSubmit: () => void; children: ReactNode }) {
  const { busy, reason, setReason, problem, isOld } = form;
  return (
    <Modal
      title={SETTINGS[setting.key].title}
      subtitle={`Now: ${setting.now.text}`}
      busy={busy}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" disabled={!isReady || isOld} busy={busy && 'Saving'}>Save</Button></>}
    >
      {children}
      <TextArea label="Reason" helper="It stands in the change history." maxLength={500} value={reason} onChange={setReason} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} message={isOld ? 'Close this window to see the change, then open it again.' : undefined} />}
    </Modal>
  );
}

/** The day from which a value holds, and what is wrong with it. */
function useFrom() {
  const [from, setFrom] = useState(companyToday);
  const box = useRef<HTMLDivElement>(null);
  return { from, setFrom, box, wrong: () => ({ ...(!from && { from: 'Choose a day.' }), ...unfinishedInputs(box.current) }) };
}

function FromField({ day: { from, setFrom, box }, helper, error }: { day: ReturnType<typeof useFrom>; helper: string; error?: string }) {
  return <div ref={box}><TextField label="From" name="from" type="date" helper={helper} value={from} onChange={setFrom} error={error} /></div>;
}

export function NewPhoneDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  // Whoever opens this window mostly wants the other one.
  const [value, setValue] = useState<NewPhone>(setting.now.value === 'FLAG' ? 'ACCEPT' : 'FLAG');
  const day = useFrom();
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value, from: day.from }, day.wrong(), ['from'])}>
      <ChoiceCards legend="When somebody signs in on another phone" quietLegend value={value} onChange={setValue} choices={NEW_PHONE_CHOICES} />
      {value === 'ACCEPT' && <Banner tone="warning" title={ACCEPT_WARNING} />}
      <FromField day={day} helper="Today, or a later day. Phones that wait by then go on waiting." error={form.problem.fields.from} />
    </SettingWindow>
  );
}

export function ForgottenDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  const [value, setValue] = useState<ForgottenCheckOut>(setting.now.value === 'CLOSE' ? 'LEAVE_OPEN' : 'CLOSE');
  const day = useFrom();
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value, from: day.from }, day.wrong(), ['from'])}>
      <ChoiceCards legend="When the check-out is still missing 4 hours after the end of the shift" quietLegend value={value} onChange={setValue} choices={FORGOTTEN_CHOICES} />
      <FromField day={day} helper="Today, or a later day. A shift that begins before this day still ends by the rule of its own day." error={form.problem.fields.from} />
    </SettingWindow>
  );
}

export function FaceCheckDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  // A company marks first, and holds back once it has seen the marks.
  const [value, setValue] = useState<FaceCheck>(setting.now.value === 'MARK' ? 'HOLD' : 'MARK');
  const day = useFrom();
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value, from: day.from }, day.wrong(), ['from'])}>
      <ChoiceCards legend="When somebody checks in" quietLegend value={value} onChange={setValue} choices={FACE_CHOICES} />
      <FromField day={day} helper="Today, or a later day. The app asks everybody for their yes and a picture before it." error={form.problem.fields.from} />
    </SettingWindow>
  );
}

export function NotEnoughLeaveDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  const [value, setValue] = useState<NotEnoughLeave>(setting.now.value === 'UNPAID' ? 'REFUSE' : 'UNPAID');
  const day = useFrom();
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value, from: day.from }, day.wrong(), ['from'])}>
      <ChoiceCards legend="When somebody takes more days than they have left" quietLegend value={value} onChange={setValue} choices={NOT_ENOUGH_CHOICES} />
      <FromField day={day} helper="Today, or a later day. It counts for leave that is recorded from this day on." error={form.problem.fields.from} />
    </SettingWindow>
  );
}

const COUNTS_FOR_NEW = 'Today, or a later day. Requests that wait by then keep the rule of the day they came.';

/** Who decides, about leave or about corrections. */
export function DecidesDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  const now = setting.now.value as WhoDecides;
  const [value, setValue] = useState(now);
  const day = useFrom();
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value, from: day.from }, day.wrong(), ['from'])}>
      <ChoiceCards legend={SETTINGS[setting.key].title} quietLegend value={value} onChange={setValue} choices={DECIDES_CHOICES} />
      <FromField day={day} helper={COUNTS_FOR_NEW} error={form.problem.fields.from} />
    </SettingWindow>
  );
}

export function PermissionLimitsDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  const now = setting.now.value as PermissionLimits;
  const [typed, setTyped] = useState({ longest: String(now.longestMinutes), perMonth: String(now.perMonth) });
  const day = useFrom();
  const [longestMinutes, perMonth] = [typed.longest, typed.perMonth].map((text) => (/^\d{1,3}$/.test(text.trim()) ? Number(text) : 0));
  const { longest, perMonth: number } = MOST_PERMISSION;
  const isGood = longestMinutes >= longest[0] && longestMinutes <= longest[1] && perMonth >= number[0] && perMonth <= number[1];
  const wrong: Record<string, string> = isGood ? {} : { value: `Enter ${longest.join(' to ')} minutes, and ${number.join(' to ')} a month.` };
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value: { longestMinutes, perMonth }, from: day.from }, { ...wrong, ...day.wrong() }, ['value', 'from'])}>
      <TextField label="Longest time that is paid, in minutes" inputMode="numeric" autoComplete="off" value={typed.longest} onChange={(next) => setTyped((all) => ({ ...all, longest: next }))} />
      <TextField label="How many a month" inputMode="numeric" autoComplete="off" value={typed.perMonth} onChange={(next) => setTyped((all) => ({ ...all, perMonth: next }))} error={form.problem.fields.value} />
      <FromField day={day} helper={COUNTS_FOR_NEW} error={form.problem.fields.from} />
    </SettingWindow>
  );
}

export function UnansweredDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  const now = setting.now.value as UnansweredDays;
  const [typed, setTyped] = useState({ remind: String(now.remind), toHr: String(now.toHr), tellOwner: String(now.tellOwner) });
  const day = useFrom();
  const numbers = UNANSWERED_FIELDS.map(({ key }) => (/^\d{1,2}$/.test(typed[key].trim()) ? Number(typed[key]) : 0));
  const [remind, toHr, tellOwner] = numbers;
  const isGood = numbers.every((one, index) => one > (numbers[index - 1] ?? 0) && one <= MOST_UNANSWERED);
  const wrong: Record<string, string> = isGood ? {} : { value: `Enter whole days from 1 to ${MOST_UNANSWERED}, each number larger than the one before.` };
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value: { remind, toHr, tellOwner }, from: day.from }, { ...wrong, ...day.wrong() }, ['value', 'from'])}>
      {UNANSWERED_FIELDS.map(({ key, label }, index) => (
        <TextField key={key} label={label} inputMode="numeric" autoComplete="off" value={typed[key]} onChange={(next) => setTyped((all) => ({ ...all, [key]: next }))} error={index === UNANSWERED_FIELDS.length - 1 ? form.problem.fields.value : undefined} />
      ))}
      <FromField day={day} helper={COUNTS_FOR_NEW} error={form.problem.fields.from} />
    </SettingWindow>
  );
}

const MOST_DAYS = 31;

export function CorrectionDaysDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  const [typed, setTyped] = useState(String(setting.now.value ?? ''));
  const day = useFrom();
  const value = /^\d{1,2}$/.test(typed.trim()) ? Number(typed) : 0;
  const wrong: Record<string, string> = value < 1 || value > MOST_DAYS ? { value: `Enter a whole number from 1 to ${MOST_DAYS}.` } : {};
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value, from: day.from }, { ...wrong, ...day.wrong() }, ['value', 'from'])}>
      <TextField label="Days back" inputMode="numeric" autoComplete="off" helper={`From 1 to ${MOST_DAYS}. With 7, a request on the 24th can be about the 17th or later.`} value={typed} onChange={setTyped} error={form.problem.fields.value} />
      <FromField day={day} helper="Today, or a later day. It counts for requests that are sent from this day on." error={form.problem.fields.from} />
    </SettingWindow>
  );
}

export function ContactDialog({ setting, onClose }: SettingDialogProps) {
  const contacts = useHrContacts();
  const form = useSettingForm(setting, onClose);
  const now = typeof setting.now.value === 'string' ? setting.now.value : THE_OWNER;
  const [chosen, setChosen] = useState(now);
  const submit = () => form.submit({ value: chosen === THE_OWNER ? null : chosen, from: companyToday() }, chosen === now ? { value: 'Choose somebody else.' } : {}, ['value']);
  return (
    <SettingWindow setting={setting} form={form} isReady={contacts.isSuccess} onClose={onClose} onSubmit={() => void submit()}>
      <Loaded query={contacts}>
        {(list) => (
          <SelectField
            label="Who stands for HR"
            helper="It counts from today. Only an Owner, or somebody who works for HR, can be named."
            // Somebody who no longer fits is not in the list.
            value={chosen === THE_OWNER || list.some(({ userId }) => userId === chosen) ? chosen : ''}
            onChange={setChosen}
            options={contactOptions(list)}
            placeholder="Choose a person"
            error={form.problem.fields.value}
          />
        )}
      </Loaded>
    </SettingWindow>
  );
}

export function LeaveYearStartDialog(props: SettingDialogProps) {
  return <LeaveDialog {...props} label="The leave year starts on" options={LEAVE_YEAR_STARTS} valueOf={Number} />;
}
export function LeaveFromDialog(props: SettingDialogProps) {
  return <LeaveDialog {...props} label="First day of leave" options={leaveFirstDays(companyToday())} valueOf={String} />;
}

export function CloseFromDialog(props: SettingDialogProps) {
  return <LeaveDialog {...props} label="First month" options={closeFirstMonths(companyToday())} valueOf={String} closes={{ title: 'This can no longer change once a month is closed', message: 'Choose the month from which attendance is complete here.' }} />;
}

const CLOSES = { title: 'This can no longer change once there is a balance or leave', message: 'That is with the first opening balance or the first leave, or within an hour after leave has started.' };
/** Settings that much hangs on, so they close. A change counts at once. */
function LeaveDialog({ setting, onClose, label, options, valueOf, closes = CLOSES }: SettingDialogProps & { label: string; options: Option[]; valueOf: (chosen: string) => string | number; closes?: typeof CLOSES }) {
  const form = useSettingForm(setting, onClose);
  const now = String(setting.now.value ?? '');
  const [chosen, setChosen] = useState(now);
  const wrong = !chosen ? 'Choose one.' : chosen === now ? 'Choose another one.' : '';
  const submit = () => form.submit({ value: valueOf(chosen), from: companyToday() }, wrong ? { value: wrong } : {}, ['value']);
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void submit()}>
      {/* A first day from long ago is not in the list. */}
      <SelectField label={label} placeholder="Choose one" value={options.some(({ value }) => value === chosen) ? chosen : ''} onChange={setChosen} options={options} error={form.problem.fields.value} />
      <Banner tone="warning" {...closes} />
    </SettingWindow>
  );
}

/** Counts from today: what was changed before stays as it is. */
export function ApprovalDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  // As it was when the window opened.
  const [now] = useState(() => (setting.now.value ?? 'OWNER') as PayApproval);
  const [value, setValue] = useState(now);
  const wrong: Record<string, string> = value === now ? { value: 'Choose another one.' } : {};
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value, from: companyToday() }, wrong, ['value', 'from'])}>
      <ChoiceCards legend="Who approves payroll" quietLegend value={value} onChange={setValue} choices={APPROVAL_CHOICES} error={form.problem.fields.value} />
      {now === 'OWNER_ALL' && value !== now && <Banner tone="info" title="What waits already goes on waiting for you." />}
    </SettingWindow>
  );
}

type MonthChoiceProps<V extends string> = SettingDialogProps & { legend: string; choices: Choice<V>[]; start: V; toValue?: (chosen: V) => HrSettingValue; children?: (chosen: V) => ReactNode };

/** One of some choices, from the first of a month on. Up to which month back is up to the server. */
function MonthChoiceDialog<V extends string>({ setting, onClose, legend, choices, start, toValue = (chosen) => chosen, children }: MonthChoiceProps<V>) {
  const form = useSettingForm(setting, onClose);
  const [months] = useState(() => firstMonths(companyToday()));
  const [value, setValue] = useState(start);
  // Before the first choice it counts for every month that the new payroll can make.
  const [month, setMonth] = useState(() => (setting.now.value === null ? FIRST_PAY_MONTH : companyToday().slice(0, 7)));
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value: toValue(value), from: `${month}-01` }, {}, ['value', 'from'])}>
      <ChoiceCards legend={legend} quietLegend value={value} onChange={setValue} choices={choices} error={form.problem.fields.value} />
      <SelectField label="From the salary of" value={month} onChange={setMonth} options={months} error={form.problem.fields.from} />
      {children?.(value)}
    </SettingWindow>
  );
}

export function DaysDialog(props: SettingDialogProps) {
  // Only a server that can take them from attendance knows what one day is worth.
  const canChoose = useHrSettings().data?.some(({ key }) => key === 'ONE_DAY_PAY');
  if (!canChoose) return <TypedDaysDialog {...props} />;
  return (
    <MonthChoiceDialog<DaysFrom> {...props} legend="Where the days come from" choices={DAYS_CHOICES} start={props.setting.now.value === 'TYPED' ? 'ATTENDANCE' : 'TYPED'}>
      {(chosen) => chosen === 'ATTENDANCE' && (
        <Banner tone="info" title="Before you save" message="The first month that is closed has to be set in the company settings, not later than this month. The pay day has to be the 4th or the 5th." />
      )}
    </MonthChoiceDialog>
  );
}

export function OneDayPayDialog(props: SettingDialogProps) {
  return <MonthChoiceDialog<OneDayPay> {...props} legend="Pay of one day" choices={ONE_DAY_CHOICES} start={props.setting.now.value === 'MONTH_DAYS' ? 'WORKING_DAYS' : 'MONTH_DAYS'} />;
}

export function CutLateDialog(props: SettingDialogProps) {
  return <MonthChoiceDialog<YesNo> {...props} legend="Late and early minutes" choices={LATE_CHOICES} start={props.setting.now.value === true ? 'false' : 'true'} toValue={(chosen) => chosen === 'true'} />;
}

/** There is only one way, so this window says what it means and asks for a yes. It counts for every month that the new payroll can make. */
function TypedDaysDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value: 'TYPED', from: `${FIRST_PAY_MONTH}-01` }, {}, [])}>
      <p className="hr-body">HR types the unpaid days and hours of each person for every month. What stands in Attendance changes no pay by itself.</p>
    </SettingWindow>
  );
}

/** It counts for the salary of whole months. How late the day can be, and from which month it can still change, is up to the server. */
export function PayDayDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  const [months] = useState(() => firstMonths(companyToday()));
  const [now] = useState(() => String(setting.now.value ?? ''));
  const [day, setDay] = useState(now);
  const [month, setMonth] = useState(() => companyToday().slice(0, 7));
  const isChosen = months.some(({ value }) => value === month);
  const wrong: Record<string, string> = { ...(!day && { value: 'Choose a day.' }), ...(!isChosen && { from: 'Choose a month.' }) };
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value: Number(day), from: `${month}-01` }, wrong, ['value', 'from'])}>
      <SelectField label="Salaries are due on" placeholder="Choose a day" helper="Of the month after the salary month." value={day} onChange={setDay} options={PAY_DAYS} error={form.problem.fields.value} />
      <SelectField label="From the salary of" placeholder="Choose a month" value={isChosen ? month : ''} onChange={setMonth} options={months} error={form.problem.fields.from} />
    </SettingWindow>
  );
}

export function TakeBackSettingDialog({ setting: { key, version }, line, onClose }: { setting: HrSetting; line: HrSettingLine; onClose: () => void }) {
  const takeBack = useTakeBackHrSetting();
  const [opened] = useState(version);
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    setProblem(NO_PROBLEM);
    try {
      await takeBack.mutateAsync({ key, id: line.id!, version: opened });
      showActionSuccess({ message: 'Change taken back' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, []));
    }
  }
  return (
    <Confirm title="Take back this change?" subtitle={SETTINGS[key].title} confirmLabel="Take back" busyLabel="Taking back" cancelLabel="Go back" danger busy={takeBack.isPending} onClose={onClose} onConfirm={() => void submit()}>
      <p className="hr-body">From {formatDate(line.from!)} it was to be: {line.text}. Without this change it stays as it is before that day.</p>
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Confirm>
  );
}
