import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CrmSheet, CrmSheetText } from '@/components/crm/bits';
import { PlanField } from '@/components/crm/PlanField';
import { HrChoiceField } from '@/components/hr/HrFields';
import { showToast } from '@/components/Toast';
import { Button, Input } from '@/components/ui';
import { useCrmAction } from '@/hooks/use-crm';
import { useTakeStep } from '@/hooks/use-crm-steps';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { crmKeys } from '@/lib/crm/crm-keys';
import { isGivenAway, type CallOutcome, type GivenAway, type Lead, type LeadDetail, type Setup } from '@/lib/crm/types';
import { dayFromToday, fromMoment, NOT_PLANNED, planProblem, plannedFor, toMoment, type DayTime } from '@/lib/crm/when';
import { choosableStatuses, comesNext, isOpen, OUTCOMES } from '@/lib/crm/words';
import { isSame } from '@/lib/kit/form-values';
import { leaveQuestion } from '@/lib/kit/leave-rules';

/** The windows of one lead: how a call went, a note, a follow-up and another status. Each keeps what was typed until it is saved, and asks before it is lost. */

/** What a list knows of a lead is enough for these, as its page may not load without a connection. */
export type BasicLead = Pick<Lead, 'id' | 'name' | 'nextFollowUpAt' | 'statusKind'>;
type Props = { lead: BasicLead; onClose: () => void };

/** What the server said about the lead goes on the page at once, without asking again. */
function useLeadAnswer(leadId: string) {
  const client = useQueryClient();
  return (answer: LeadDetail | GivenAway) => {
    if (!isGivenAway(answer)) client.setQueryData(crmKeys.lead(leadId), answer);
  };
}

/** For the buttons that close a window without saving: asks first when something in it would be lost, as the page below it then does too. */
function useAskedClose({ isTyped, isBusy }: { isTyped: boolean; isBusy: boolean }, onClose: () => void): () => void {
  const question = leaveQuestion({ isTyped, stage: isBusy ? 'sending' : 'open', keepsDraft: false, keepsSent: false });
  const leave = () => askToLeave(question, () => undefined);
  useLeaveGuard(question, leave);
  return () => void leave().then((mayGo) => (mayGo ? onClose() : undefined));
}

/** Tomorrow, unless nothing comes next, something later is planned already or the lead is over. */
function suggested(outcome: CallOutcome | null, lead: BasicLead): DayTime {
  const planned = lead.nextFollowUpAt !== null && new Date(lead.nextFollowUpAt) > new Date();
  return planned || !isOpen(lead.statusKind) || !comesNext(outcome) ? NOT_PLANNED : plannedFor(dayFromToday(1));
}

/** "How did the call go?" It is open when the person comes back from the dialler. */
export function CallSheet({ lead, onClose }: Props) {
  const step = useTakeStep();
  const onAnswer = useLeadAnswer(lead.id);
  // For a call that is told of later: this window opens with the dialler.
  const [madeAt] = useState(() => new Date().toISOString());
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [note, setNote] = useState('');
  /** Null until the person plans something else than what is suggested. */
  const [planned, setPlanned] = useState<DayTime | null>(null);
  const followUp = planned ?? suggested(outcome, lead);
  const close = useAskedClose({ isTyped: outcome !== null || note.trim() !== '' || planned !== null, isBusy: step.busy }, onClose);

  const save = async () => {
    const wrong = outcome ? planProblem(followUp) : 'Choose how the call went';
    if (wrong) return step.setProblem(wrong);
    const body = { outcome, note: note.trim() || undefined, followUpAt: toMoment(followUp) ?? undefined, madeAt };
    if (await step.take({ kind: 'call', about: lead.name, leadId: lead.id, method: 'post', path: `/crm/leads/${lead.id}/calls`, body }, { saved: 'Call saved', onAnswer })) onClose();
  };
  return (
    <CrmSheet title="How did the call go?" subtitle={lead.name} busy={step.busy} problem={step.problem ?? undefined} onClose={close}
      footer={<><Button label="No call was made" variant="secondary" size="sm" disabled={step.busy} onPress={close} /><Button label="Save call" size="sm" loading={step.busy} onPress={() => void save()} /></>}>
      <HrChoiceField value={outcome ?? ''} onChange={(next: CallOutcome) => { setOutcome(next); step.setProblem(null); }} choices={OUTCOMES.map(({ value, label }) => ({ value, title: label }))} disabled={step.busy} />
      <Input label="What was said" value={note} onChangeText={setNote} placeholder="Example: wants 20 chairs, asked for a price" maxLength={4000} multiline />
      <PlanField value={followUp} onChange={setPlanned} />
    </CrmSheet>
  );
}

export function NoteSheet({ lead, onClose }: Props) {
  const step = useTakeStep();
  const onAnswer = useLeadAnswer(lead.id);
  const [note, setNote] = useState('');
  const close = useAskedClose({ isTyped: note.trim() !== '', isBusy: step.busy }, onClose);
  const save = async () => {
    if (!note.trim()) return step.setProblem('Type the note');
    if (await step.take({ kind: 'note', about: lead.name, leadId: lead.id, method: 'post', path: `/crm/leads/${lead.id}/notes`, body: { note: note.trim() } }, { saved: 'Note saved', onAnswer })) onClose();
  };
  return (
    <CrmSheet title="Write a note" subtitle={lead.name} busy={step.busy} problem={step.problem ?? undefined} onClose={close}
      footer={<><Button label="Go back" variant="secondary" size="sm" disabled={step.busy} onPress={close} /><Button label="Save note" size="sm" loading={step.busy} onPress={() => void save()} /></>}>
      <Input label="Note" value={note} onChangeText={setNote} maxLength={4000} multiline autoFocus />
    </CrmSheet>
  );
}

/** Plans the next contact, or moves the one that is planned (`moving`). */
export function FollowUpSheet({ lead, moving, onClose }: Props & { moving?: { id: string; dueAt: string } }) {
  const step = useTakeStep();
  const onAnswer = useLeadAnswer(lead.id);
  const [start] = useState<DayTime>(() => (moving ? fromMoment(moving.dueAt) : plannedFor(dayFromToday(1))));
  const [when, setWhen] = useState(start);
  const [note, setNote] = useState('');
  const close = useAskedClose({ isTyped: !isSame(when, start) || note.trim() !== '', isBusy: step.busy }, onClose);
  const save = async () => {
    const wrong = planProblem(when, { needed: true });
    if (wrong) return step.setProblem(wrong);
    const dueAt = toMoment(when);
    const done = moving
      ? await step.take({ kind: 'follow-up-change', about: lead.name, leadId: lead.id, method: 'patch', path: `/crm/follow-ups/${moving.id}`, body: { dueAt } }, { saved: 'Follow-up moved', onAnswer })
      : await step.take({ kind: 'follow-up', about: lead.name, leadId: lead.id, method: 'post', path: `/crm/leads/${lead.id}/follow-ups`, body: { dueAt, note: note.trim() || undefined } }, { saved: 'Follow-up planned', onAnswer });
    if (done) onClose();
  };
  return (
    <CrmSheet title={moving ? 'Move the follow-up' : 'Plan a follow-up'} subtitle={lead.name} busy={step.busy} problem={step.problem ?? undefined} onClose={close}
      footer={<><Button label="Go back" variant="secondary" size="sm" disabled={step.busy} onPress={close} /><Button label="Save" size="sm" loading={step.busy} onPress={() => void save()} /></>}>
      <PlanField label="When?" optional={false} value={when} onChange={setWhen} />
      {moving ? null : <Input label="What for?" value={note} onChangeText={setNote} placeholder="Example: send the price first" maxLength={500} />}
    </CrmSheet>
  );
}

/** Another status by hand, with a reason when it closes the lead. */
export function StatusSheet({ lead, doc, onClose }: { lead: LeadDetail; onClose: () => void; doc: Setup['document'] | undefined }) {
  const action = useCrmAction();
  const [statusKey, setStatusKey] = useState('');
  const [reason, setReason] = useState('');
  const close = useAskedClose({ isTyped: statusKey !== '' || reason.trim() !== '', isBusy: action.busy }, onClose);
  const choices = choosableStatuses(doc, lead.statusKey);
  const closes = choices.find((one) => one.key === statusKey)?.kind === 'CLOSED';
  const save = async () => {
    if (!statusKey) return action.setProblem('Choose a status');
    if (closes && !reason.trim()) return action.setProblem('Say why the lead is closed');
    if (await action.run({ path: `/crm/leads/${lead.id}/status`, body: { statusKey, reason: closes ? reason.trim() : undefined } }, { onDone: () => showToast('Status saved') })) onClose();
  };
  return (
    <CrmSheet title="Change the status" subtitle={lead.name} busy={action.busy} problem={action.problem ?? undefined} onClose={close}
      footer={<><Button label="Go back" variant="secondary" size="sm" disabled={action.busy} onPress={close} /><Button label="Save" size="sm" loading={action.busy} onPress={() => void save()} /></>}>
      <HrChoiceField value={statusKey} onChange={setStatusKey} choices={choices.map(({ key, name, kind }) => ({ value: key, title: name, ...(kind === 'CLOSED' ? { body: 'Closes the lead' } : {}) }))} disabled={action.busy} />
      {closes ? <Input label="Why?" value={reason} onChangeText={setReason} maxLength={500} placeholder="Example: bought elsewhere" /> : null}
      {choices.length === 0 ? <CrmSheetText>There is no other status to choose.</CrmSheetText> : null}
    </CrmSheet>
  );
}
