import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { CrmSheet, CrmSheetText } from '@/components/crm/bits';
import { DateField } from '@/components/DateField';
import { HrChoiceField } from '@/components/hr/HrFields';
import { showToast } from '@/components/Toast';
import { Button, Input } from '@/components/ui';
import { useCrmAction } from '@/hooks/use-crm';
import { dealPage } from '@/lib/crm/crm-links';
import { amountOf } from '@/lib/crm/lead-form';
import type { Deal, DealDetail, LeadDetail, Setup } from '@/lib/crm/types';
import { plainDayText } from '@/lib/crm/when';
import { stagesOf } from '@/lib/crm/words';
import { approvalKeys } from '@/lib/query-keys';

/** The windows of a deal: another stage, why it was lost, and what it is about. Moving needs the server there and then: it knows what a stage asks for. */

type Action = ReturnType<typeof useCrmAction>;

/** Moves the deal and says what came of it: a stage that somebody has to approve keeps it where it is. */
export const moveDeal = (action: Action, deal: Pick<Deal, 'id'>, to: { stageKey: string; lostReason?: string; lostNote?: string }, onRefused?: (error: unknown) => void) =>
  action.run<DealDetail>({ path: `/crm/deals/${deal.id}/stage`, body: to }, { onDone: (now) => showToast(now?.approval?.stageKey === to.stageKey ? 'Sent for approval' : 'Deal moved'), onRefused, also: [approvalKeys.all] });

/** Every stage of the deal. `to`: chosen already, such as by "Lost". */
export function StageSheet({ deal, doc, to, onClose }: { deal: Deal; doc: Setup['document'] | undefined; to?: string; onClose: () => void }) {
  const action = useCrmAction();
  const [stageKey, setStageKey] = useState(to ?? '');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const stages = stagesOf(doc, deal.pipelineKey).filter((one) => one.active && one.key !== deal.stageKey);
  const lost = stages.find((one) => one.key === stageKey)?.kind === 'LOST';
  const save = async () => {
    if (!stageKey) return action.setProblem('Choose a stage');
    if (lost && !reason) return action.setProblem('Choose why the sale was lost');
    if (await moveDeal(action, deal, { stageKey, ...(lost ? { lostReason: reason, lostNote: note.trim() || undefined } : {}) })) onClose();
  };
  return (
    <CrmSheet title={to && lost ? 'Why was the sale lost?' : 'Move the deal'} subtitle={deal.title} busy={action.busy} endIsNew={lost} problem={action.problem ?? undefined} onClose={onClose}
      footer={<><Button label="Go back" variant="secondary" size="sm" disabled={action.busy} onPress={onClose} /><Button label={lost ? 'Mark as lost' : 'Move'} size="sm" loading={action.busy} onPress={() => void save()} /></>}>
      {to ? null : <HrChoiceField label="To which stage?" value={stageKey} onChange={(next) => { setStageKey(next); action.setProblem(null); }} choices={stages.map((one) => ({ value: one.key, title: one.name }))} disabled={action.busy} />}
      {lost ? (
        <>
          <HrChoiceField label={to ? undefined : 'Why was it lost?'} value={reason} onChange={(next) => { setReason(next); action.setProblem(null); }} choices={(doc?.lostReasons ?? []).filter((one) => one.active).map((one) => ({ value: one.key, title: one.name }))} disabled={action.busy} />
          <Input label="Note (optional)" value={note} onChangeText={setNote} maxLength={500} />
        </>
      ) : null}
    </CrmSheet>
  );
}

/** A new deal of a lead, or the name, the worth and the date of one that is there. */
export function DealSheet({ deal, lead, onClose }: { deal?: DealDetail; lead?: LeadDetail; onClose: () => void }) {
  const action = useCrmAction();
  const [title, setTitle] = useState(deal?.title ?? lead?.need.slice(0, 120) ?? '');
  const [value, setValue] = useState(deal?.value ? String(Number(deal.value)) : '');
  const [expectedOn, setExpectedOn] = useState(deal?.expectedOn ?? '');
  const save = async () => {
    const amount = amountOf(value);
    const wrong = !title.trim() ? 'Type a name for the deal' : amount === null ? 'Type the worth as a number' : null;
    if (wrong) return action.setProblem(wrong);
    if (deal) {
      // Only what was changed: the worth follows the products as long as nobody types another one.
      const body = {
        ...(title.trim() === deal.title ? {} : { title: title.trim() }),
        ...((amount ?? null) === (deal.value === null ? null : Number(deal.value)) ? {} : { value: amount ?? null }),
        ...(expectedOn === (deal.expectedOn ?? '') ? {} : { expectedOn: expectedOn || null }),
      };
      if (Object.keys(body).length === 0 || (await action.run({ method: 'patch', path: `/crm/deals/${deal.id}`, body }, { onDone: () => showToast('Deal saved') }))) onClose();
      return;
    }
    if (!lead) return;
    const body = { title: title.trim(), ...(amount === undefined ? {} : { value: amount }), ...(expectedOn ? { expectedOn } : {}) };
    await action.run<DealDetail>({ path: `/crm/leads/${lead.id}/deals`, body }, {
      onDone: (made) => {
        showToast('Deal added');
        onClose();
        router.push(dealPage(made.id) as Href);
      },
    });
  };
  return (
    <CrmSheet title={deal ? 'Change the deal' : 'Add a deal'} subtitle={deal ? undefined : lead?.name} busy={action.busy} problem={action.problem ?? undefined} onClose={onClose}
      footer={<><Button label="Go back" variant="secondary" size="sm" disabled={action.busy} onPress={onClose} /><Button label={deal ? 'Save' : 'Add deal'} size="sm" loading={action.busy} onPress={() => void save()} /></>}>
      <Input label="What is it about?" value={title} onChangeText={setTitle} maxLength={200} />
      <Input label="What is it worth?" value={value} onChangeText={setValue} keyboardType="decimal-pad" placeholder="₹" />
      <DateField label="When do you expect it?" value={expectedOn} onChange={setExpectedOn} format={plainDayText} onClear={() => setExpectedOn('')} />
      <CrmSheetText>Products and quotations of a deal are added on the website.</CrmSheetText>
    </CrmSheet>
  );
}
