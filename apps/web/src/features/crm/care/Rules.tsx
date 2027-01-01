import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Notice, Panel } from '../components/bits';
import { useSetup } from '../hooks';
import { useTemplates } from '../inbox/hooks';
import { useRemoveRule, useRules, useSaveRule, type CareKind, type CareRule } from './hooks';
import { KIND } from './words';

const DAYS: Record<CareKind, number> = { WARRANTY: 30, RENEWAL: 30, SERVICE: 180, REPEAT: 90, FEEDBACK: 3, SOLVED: 0, BIRTHDAY: 0 };
/** Nobody is asked anything without a message: there is no task in place of it. */
const asks = (kind: CareKind) => kind === 'FEEDBACK' || kind === 'SOLVED';
const failed = (error: unknown, fallback: string) => toast.error(getApiErrorMessage(error, fallback));

export function Rules() {
  const rules = useRules();
  const remove = useRemoveRule();
  const { confirm, confirmDialog } = useConfirm();
  const [editing, setEditing] = useState<'new' | CareRule | null>(null);
  if (editing) return <RuleForm rule={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />;
  const drop = async (rule: CareRule) => {
    if (!(await confirm({ title: `Delete ${rule.name}?`, description: 'What was sent and done stays on record.', confirmLabel: 'Delete', variant: 'destructive' }))) return;
    remove.mutate(rule.id, { onError: (error) => failed(error, 'Could not delete it') });
  };
  return (
    <div className="space-y-4">
      <Button type="button" size="sm" onClick={() => setEditing('new')}>New reminder</Button>
      <QueryState query={rules} what="reminders" rows={3} cols={2} isEmpty={(data) => data.length === 0} empty={<p className="text-sm text-muted-foreground">No reminder yet. For example: 30 days before a warranty ends.</p>}>
        {(data) => (
          <ul className="space-y-3">
            {data.map((rule) => (
              <li key={rule.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold">{rule.name}</h2><Badge variant={rule.active ? 'success' : 'secondary'}>{rule.active ? 'On' : 'Off'}</Badge>
                  <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Change ${rule.name}`} onClick={() => setEditing(rule)}>Change</Button>
                  <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${rule.name}`} onClick={() => void drop(rule)}>Delete</Button>
                </div>
                <p className="mt-1 text-muted-foreground">{rule.days} days {KIND[rule.kind].when}{rule.category ? `, ${rule.category} only` : ''}. {rule.template ? `Sends "${rule.template.title}" to those who agreed${asks(rule.kind) ? '. The others are not asked.' : ', a task for the others.'}` : 'A task for staff.'}</p>
                {rule.stopReason ? <Notice warn title="It was switched off">{rule.stopReason}</Notice> : null}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {confirmDialog}
    </div>
  );
}

function RuleForm({ rule, onDone }: { rule: CareRule | null; onDone: () => void }) {
  const access = useCrmAccess();
  const templates = useTemplates();
  const birthdays = useSetup().data?.document.features.loyalty === true;
  const desk = useSetup().data?.document.features.serviceDesk === true;
  const save = useSaveRule();
  const [name, setName] = useState(rule?.name ?? '');
  const [shopId, setShopId] = useState(rule?.shopId ?? access.homeShopId ?? '');
  const [kind, setKind] = useState<CareKind>(rule?.kind ?? 'WARRANTY');
  const [days, setDays] = useState(rule?.days ?? DAYS.WARRANTY);
  const [category, setCategory] = useState(rule?.category ?? '');
  const [templateId, setTemplateId] = useState(rule?.template?.id ?? '');
  const [active, setActive] = useState(rule?.active ?? true);
  const approved = (templates.data ?? []).filter((one) => one.status === 'APPROVED' || one.id === rule?.template?.id);
  const send = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ id: rule?.id, name: name.trim(), shopId, kind, category: category.trim(), days, templateId: templateId || null, active }, { onSuccess: () => { toast.success('Saved'); onDone(); }, onError: (error) => failed(error, 'Could not save the reminder') });
  };
  return (
    <Panel title={rule ? 'Change the reminder' : 'New reminder'} className="max-w-2xl">
      <form className="space-y-4" onSubmit={send}>
        <label className="block text-sm font-medium"><span className="mb-1 block">Name</span><Input maxLength={80} value={name} placeholder="Warranty ends soon" onChange={(event) => setName(event.target.value)} /></label>
        {!rule && access.shops.length > 1 ? <div className="text-sm font-medium"><span className="mb-1 block">Shop</span><ChoiceSelect aria-label="Shop" value={shopId} onValueChange={setShopId} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /></div> : null}
        {rule ? <p className="text-sm">{KIND[kind].name}</p> : <div className="text-sm font-medium"><span className="mb-1 block">What about</span><ChoiceSelect aria-label="What about" value={kind} onValueChange={(next) => { setKind(next as CareKind); setDays(DAYS[next as CareKind]); }} options={(Object.keys(KIND) as CareKind[]).filter((one) => one !== 'BIRTHDAY' || birthdays).filter((one) => one !== 'SOLVED' || desk).map((one) => ({ value: one, label: KIND[one].name }))} /></div>}
        <label className="flex flex-wrap items-center gap-2 text-sm"><Input type="number" min={0} max={1100} className="w-24" aria-label="Days" value={days} onChange={(event) => setDays(Math.min(1100, Math.max(0, Math.round(Number(event.target.value) || 0))))} /> days {KIND[kind].when}</label>
        {kind === 'RENEWAL' || kind === 'BIRTHDAY' || kind === 'SOLVED' ? null : <label className="block text-sm font-medium"><span className="mb-1 block">Only for this product category (optional)</span><Input maxLength={200} value={category} onChange={(event) => setCategory(event.target.value)} /></label>}
        <div className="text-sm font-medium"><span className="mb-1 block">WhatsApp message</span>
          <ChoiceSelect aria-label="WhatsApp message" value={templateId} onValueChange={setTemplateId} emptyLabel={asks(kind) ? 'Choose a message' : 'None: a task for staff'} options={approved.map((one) => ({ value: one.id, label: one.title }))} />
          <p className="mt-1 font-normal text-muted-foreground">{`{{name}}, {{company}}, {{shop}}, {{product}} and {{date}} are filled in.${asks(kind) ? ' {{link}} takes the customer to the question.' : ''} It goes only to people who agreed to ${kind === 'REPEAT' || kind === 'BIRTHDAY' || approved.find((one) => one.id === templateId)?.category === 'MARKETING' ? 'offers' : 'service messages'}. WhatsApp charges for each one.`}</p>
        </div>
        <div className="flex items-center justify-between gap-2 text-sm"><span className="font-medium">It is on</span><Switch aria-label="It is on" checked={active} onCheckedChange={setActive} /></div>
        <div className="flex gap-2"><Button type="submit" loading={save.isPending} disabled={!name.trim() || !shopId || (asks(kind) && !templateId)}>Save</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
      </form>
    </Panel>
  );
}
