import { useState } from 'react';
import { useTakeBackLeaveRules, useUpdateLeaveType, useLeaveTypes, type LeaveType, type LeaveVersion } from '@/hooks/use-leave';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate } from '../data/dates';
import { useOpenedRecord } from '../job/opened-record';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Confirm, Modal } from '../ui/dialogs';
import { TextField } from '../ui/fields';

const NAMES = ['name', 'shortName'];
/** What is wrong with the names, before they are sent. */
export const namesWrong = (name: string, shortName: string): Record<string, string> => ({
  ...(!name.trim() && { name: 'Give the leave type a name.' }),
  ...(!shortName.trim() && { shortName: 'Give it a short name.' }),
});

export function NameFields({ name, shortName, errors, onChange }: { name: string; shortName: string; errors: Record<string, string>; onChange: (names: { name?: string; shortName?: string }) => void }) {
  return (
    <>
      <TextField label="Name" placeholder="Marriage leave" autoComplete="off" maxLength={60} value={name} onChange={(next) => onChange({ name: next })} error={errors.name} />
      <TextField label="Short name" placeholder="Marriage" helper="It stands at the top of tables." autoComplete="off" maxLength={20} value={shortName} onChange={(next) => onChange({ shortName: next })} error={errors.shortName} />
    </>
  );
}

/** A window works on the type it was opened with; "Reload" takes in what somebody else has changed since. */
export function useOpenedType(openedWith: LeaveType, fields: readonly string[]) {
  const { refetch } = useLeaveTypes();
  return useOpenedRecord(openedWith, fields, async () => {
    const { data, error } = await refetch();
    return { data: data?.find(({ id }) => id === openedWith.id), error };
  });
}

export function RenameLeaveTypeDialog({ type: openedWith, onClose }: { type: LeaveType; onClose: () => void }) {
  const update = useUpdateLeaveType();
  const { record: type, errors, show, clear, refused, banner } = useOpenedType(openedWith, NAMES);
  const [typed, setTyped] = useState<{ name?: string; shortName?: string }>({});
  const { name, shortName } = { name: type.name, shortName: type.shortName, ...typed };

  async function submit() {
    const fields = namesWrong(name, shortName);
    show({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      await update.mutateAsync({ id: type.id, version: type.version, name: name.trim(), shortName: shortName.trim() });
      showActionSuccess({ message: 'Leave type saved' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }
  return (
    <Modal
      title="Edit the name"
      subtitle="To change the days, use “Change the rules”."
      busy={update.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={update.isPending} onClick={onClose} /><Button type="submit" busy={update.isPending && 'Saving'}>Save</Button></>}
    >
      <NameFields name={name} shortName={shortName} errors={errors} onChange={(names) => { setTyped((now) => ({ ...now, ...names })); clear(); }} />
      {banner}
    </Modal>
  );
}

/** Asks first, and says in the window why it was refused. */
function useConfirmed(work: () => Promise<unknown>, done: string, onClose: () => void) {
  const [problem, setProblem] = useState(NO_PROBLEM);
  async function submit() {
    setProblem(NO_PROBLEM);
    try {
      await work();
      showActionSuccess({ message: done });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, []));
    }
  }
  return { submit: () => void submit(), refusal: problem.window && <Banner tone="danger" title={problem.window} /> };
}

export function ArchiveLeaveTypeDialog({ type, onClose }: { type: LeaveType; onClose: () => void }) {
  const update = useUpdateLeaveType();
  const [{ id, version }] = useState(type);
  const { submit, refusal } = useConfirmed(() => update.mutateAsync({ id, version, archived: true }), 'Leave type archived', onClose);
  return (
    <Confirm title={`Put ${type.name} in the archive?`} confirmLabel="Archive" busyLabel="Archiving" danger busy={update.isPending} onClose={onClose} onConfirm={submit}>
      <p className="hr-body">It gives no days any more. What people have left stays, but nobody can change it while the type is in the archive. When you take it out again, it counts from that day on.</p>
      {refusal}
    </Confirm>
  );
}

export function TakeBackRulesDialog({ type, rules, onClose }: { type: LeaveType; rules: LeaveVersion; onClose: () => void }) {
  const takeBack = useTakeBackLeaveRules();
  const [{ id, version }] = useState(type);
  const { submit, refusal } = useConfirmed(() => takeBack.mutateAsync({ id, versionId: rules.id, version }), 'Change taken back', onClose);
  // Newest first. Behind the first rules of a type nothing holds, so it starts with those after them.
  const [next] = type.versions.at(-1)?.id === rules.id ? type.versions.slice(-2) : [];
  return (
    <Confirm title="Take back this change?" subtitle={type.name} confirmLabel="Take back" busyLabel="Taking back" cancelLabel="Go back" danger busy={takeBack.isPending} onClose={onClose} onConfirm={submit}>
      <p className="hr-body">New rules were to start on {formatDate(rules.validFrom!)}. {next ? `Without them the type starts on ${formatDate(next.validFrom!)}.` : 'Without them it keeps the rules it has before that day.'}</p>
      {refusal}
    </Confirm>
  );
}
