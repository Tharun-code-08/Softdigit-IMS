import { useRef, useState, type ReactNode } from 'react';
import { refusalCode, useHrContacts, useSetHrSetting, useTakeBackHrSetting, type HrSetting, type HrSettingLine } from '@/hooks/use-hr-settings';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate } from '../data/dates';
import { unfinishedInputs } from '../employees/typed-inputs';
import { companyToday } from '../payroll/payroll-format';
import { FIRST_PAY_MONTH } from '../payroll/setup/setup-text';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Confirm, Modal } from '../ui/dialogs';
import { ChoiceCards, SelectField, TextArea, TextField } from '../ui/fields';
import { Loaded } from '../ui/page';
import { ACCEPT_WARNING, contactOptions, NEW_PHONE_CHOICES, SETTINGS, THE_OWNER, type NewPhone } from './settings-text';

export type SettingDialogProps = { setting: HrSetting; onClose: () => void };

/** Saving one setting: what is wrong, and what is sent. The version is the one this window was opened with. */
function useSettingForm({ key, version }: HrSetting, onClose: () => void) {
  const save = useSetHrSetting();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [opened] = useState(version);
  const [isOld, setIsOld] = useState(false);

  async function submit(change: { value: string | null; from: string }, found: Record<string, string>, fields: string[]) {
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

export function NewPhoneDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  // Whoever opens this window mostly wants the other one.
  const [value, setValue] = useState<NewPhone>(setting.now.value === 'FLAG' ? 'ACCEPT' : 'FLAG');
  const [from, setFrom] = useState(companyToday);
  const dayBox = useRef<HTMLDivElement>(null);
  const submit = () => form.submit({ value, from }, { ...(!from && { from: 'Choose a day.' }), ...unfinishedInputs(dayBox.current) }, ['from']);
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <ChoiceCards legend="When somebody signs in on another phone" quietLegend value={value} onChange={setValue} choices={NEW_PHONE_CHOICES} />
      {value === 'ACCEPT' && <Banner tone="warning" title={ACCEPT_WARNING} />}
      <div ref={dayBox}><TextField label="From" name="from" type="date" helper="Today, or a later day. Phones that wait by then go on waiting." value={from} onChange={setFrom} error={form.problem.fields.from} /></div>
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

/** There is only one way, so this window says what it means and asks for a yes. It counts for every month that the new payroll can make. */
export function DaysDialog({ setting, onClose }: SettingDialogProps) {
  const form = useSettingForm(setting, onClose);
  return (
    <SettingWindow setting={setting} form={form} onClose={onClose} onSubmit={() => void form.submit({ value: 'TYPED', from: `${FIRST_PAY_MONTH}-01` }, {}, [])}>
      <p className="hr-body">HR types the unpaid days and hours of each person for every month. What stands in Attendance changes no pay by itself.</p>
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
