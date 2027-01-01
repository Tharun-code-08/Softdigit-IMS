import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatMoney } from '@/lib/format-money';
import { useCrmAccess } from '../access';
import { Chips, Facts, Notice, Panel } from '../components/bits';
import { useEmailTemplates } from '../email/hooks';
import { useSetup } from '../hooks';
import { useTemplates } from '../inbox/hooks';
import { dayFromToday, dayText, fromMoment, NOT_PLANNED, toMoment, whenText } from '../when';
import { useCampaignAction, useCampaigns, usePreview, useRemoveCampaign, useResult, useSaveCampaign, useSegments } from './hooks';
import type { Campaign, CampaignState, Channel } from './types';
import { whyWithout } from './words';

const STATE: Record<CampaignState, [BadgeProps['variant'], string]> = { DRAFT: ['secondary', 'Draft'], SCHEDULED: ['info', 'Waits for its time'], RUNNING: ['info', 'Being sent'], STOPPED: ['warning', 'Stopped'], DONE: ['success', 'Sent'] };
const failed = (error: unknown, fallback: string) => toast.error(getApiErrorMessage(error, fallback));
const withBlanks = (template: NonNullable<Campaign['template']>) => template.body.replace(/\{\{(\d+)\}\}/g, (all, n: string) => (template.variables[Number(n) - 1] ? `{{${template.variables[Number(n) - 1]}}}` : all));

export default function Campaigns() {
  const list = useCampaigns();
  const [params, setParams] = useSearchParams();
  const [writing, setWriting] = useState<'new' | Campaign | null>(null);
  const open = (id?: string) => { setWriting(null); setParams({ view: 'campaigns', ...(id ? { campaign: id } : {}) }, { replace: true }); };
  if (writing) return <CampaignForm campaign={writing === 'new' ? null : writing} onDone={open} />;
  return (
    <QueryState query={list} what="campaigns" rows={3} cols={3} isEmpty={() => false}>
      {(data) => {
        const chosen = data.find((one) => one.id === params.get('campaign'));
        if (chosen) return <Shown key={`${chosen.id}:${chosen.state}`} campaign={chosen} onBack={() => open()} onChange={() => setWriting(chosen)} />;
        return (
          <div className="space-y-4">
            <Button type="button" size="sm" onClick={() => setWriting('new')}>New campaign</Button>
            {data.length === 0 ? <p className="text-sm text-muted-foreground">No campaign yet.</p> : (
              <ul className="space-y-3">
                {data.map((one) => (
                  <li key={one.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-4 text-sm">
                    <button type="button" className="font-semibold text-primary hover:underline" onClick={() => open(one.id)}>{one.name}</button>
                    <Badge variant={STATE[one.state][0]}>{STATE[one.state][1]}</Badge>
                    <span className="text-muted-foreground">{[one.channel === 'EMAIL' ? 'By email' : null, one.segment?.name, one.shop.name, one.people === null ? null : `${one.people} people`, one.state === 'SCHEDULED' && one.startAt ? `starts ${whenText(one.startAt)}` : null].filter(Boolean).join(', ')}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      }}
    </QueryState>
  );
}

function CampaignForm({ campaign, onDone }: { campaign: Campaign | null; onDone: (id?: string) => void }) {
  const access = useCrmAccess();
  const segments = useSegments();
  const templates = useTemplates();
  const save = useSaveCampaign();
  const [name, setName] = useState(campaign?.name ?? '');
  const [segmentId, setSegmentId] = useState(campaign?.segment?.id ?? '');
  const [templateId, setTemplateId] = useState(campaign?.template?.id ?? '');
  const [windowDays, setWindowDays] = useState(campaign?.windowDays ?? 30);
  const features = useSetup().data?.document.features;
  const mayMail = features?.emailCampaigns === true && features.email;
  const [channel, setChannel] = useState<Channel>(campaign?.channel ?? 'WHATSAPP');
  const byMail = channel === 'EMAIL';
  const emails = useEmailTemplates(mayMail);
  const [emailTemplateId, setEmailTemplateId] = useState(campaign?.email?.id ?? '');
  const [later, setLater] = useState(Boolean(campaign?.startAt));
  const [at, setAt] = useState(campaign?.startAt ? fromMoment(campaign.startAt) : NOT_PLANNED);
  const startAt = later ? toMoment(at) : null;
  // A campaign stays with its shop, so then only that shop's groups fit.
  const groups = (segments.data ?? []).filter((one) => !campaign || one.shopId === campaign.shop.id);
  const group = groups.find((one) => one.id === segmentId);
  const approved = (templates.data ?? []).filter((one) => one.status === 'APPROVED');
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!group) return;
    save.mutate({ id: campaign?.id, name: name.trim(), shopId: group.shopId, segmentId, channel, ...(byMail ? { emailTemplateId } : { templateId }), startAt, windowDays }, { onSuccess: ({ id }) => { toast.success('Saved as a draft'); onDone(id); }, onError: (error) => failed(error, 'Could not save the campaign') });
  };
  return (
    <Panel title={campaign ? 'Change the campaign' : 'New campaign'} className="max-w-2xl">
      <form className="space-y-4" onSubmit={send}>
        <label className="block text-sm font-medium"><span className="mb-1 block">Name, for your own list</span><Input maxLength={80} value={name} placeholder="Diwali offer" onChange={(event) => setName(event.target.value)} /></label>
        <div className="text-sm font-medium"><span className="mb-1 block">Who gets it</span>
          {segments.data && groups.length === 0 ? <p className="font-normal text-muted-foreground">Make a customer group first.</p>
            : <ChoiceSelect aria-label="Customer group" value={segmentId} onValueChange={setSegmentId} options={groups.map((one) => ({ value: one.id, label: access.shops.length > 1 ? `${one.name}, ${access.shops.find((shop) => shop.id === one.shopId)?.name ?? ''}` : one.name }))} />}
        </div>
        {mayMail ? <Chips<Channel> label="How it goes" options={[{ value: 'WHATSAPP', label: 'WhatsApp' }, { value: 'EMAIL', label: 'Email' }]} value={channel} onChange={setChannel} /> : null}
        {byMail ? (
          <div className="text-sm font-medium"><span className="mb-1 block">What they get</span>
            {emails.data && emails.data.length === 0 ? <p className="font-normal text-muted-foreground">No email text yet. <Link to="/crm/templates" className="text-primary hover:underline">Write one</Link>.</p>
              : <ChoiceSelect aria-label="Email text" value={emailTemplateId} onValueChange={setEmailTemplateId} options={(emails.data ?? []).map((one) => ({ value: one.id, label: one.name }))} />}
            <p className="mt-1 font-normal text-muted-foreground">{'{{name}} and {{shop}} are filled in for each person. A link to stop these emails is added below the text.'}</p>
          </div>
        ) : <div className="text-sm font-medium"><span className="mb-1 block">What they get</span>
          {templates.data && approved.length === 0 ? <p className="font-normal text-muted-foreground">No approved message yet. <Link to="/crm/templates" className="text-primary hover:underline">Write one</Link>.</p>
            : <ChoiceSelect aria-label="WhatsApp message" value={templateId} onValueChange={setTemplateId} options={approved.map((one) => ({ value: one.id, label: one.title }))} />}
          <p className="mt-1 font-normal text-muted-foreground">{'{{name}}, {{company}} and {{shop}} are filled in for each person.'}</p>
        </div>}
        <div className="space-y-2">
          <Chips label="When it starts" options={[{ value: 'now', label: 'As soon as it is approved' }, { value: 'later', label: 'On a day and time' }]} value={later ? 'later' : 'now'} onChange={(value) => { setLater(value === 'later'); if (value === 'later' && !at.day) setAt({ day: dayFromToday(1), time: '10:00' }); }} />
          {later ? <div className="flex flex-wrap items-center gap-2"><Input type="date" className="w-44" aria-label="Day it starts" min={dayFromToday(0)} value={at.day} onChange={(event) => setAt({ ...at, day: event.target.value })} /><Input type="time" className="w-36" aria-label="Time it starts" value={at.time} onChange={(event) => setAt({ ...at, time: event.target.value })} /></div> : null}
          <p className="text-sm text-muted-foreground">It is sent in your working hours only.</p>
        </div>
        <label className="flex flex-wrap items-center gap-2 text-sm">Count what they buy in the <Input type="number" min={1} max={90} className="w-20" aria-label="Days a sale counts" value={windowDays || ''} onChange={(event) => setWindowDays(Math.min(90, Math.max(0, Math.round(Number(event.target.value) || 0))))} /> days after it</label>
        <div className="flex gap-2">
          <Button type="submit" loading={save.isPending} disabled={!name.trim() || !group || !(byMail ? emailTemplateId : templateId) || (later && !startAt) || windowDays < 1}>Save the draft</Button>
          <Button type="button" variant="ghost" onClick={() => onDone(campaign?.id)}>Cancel</Button>
        </div>
      </form>
    </Panel>
  );
}

function Shown({ campaign, onBack, onChange }: { campaign: Campaign; onBack: () => void; onChange: () => void }) {
  const [tone, words] = STATE[campaign.state];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onBack}>All campaigns</Button>
        <h2 className="font-semibold">{campaign.name}</h2><Badge variant={tone}>{words}</Badge>
      </div>
      {campaign.template ? <Panel title="The message"><p className="whitespace-pre-wrap text-sm wrap-anywhere">{withBlanks(campaign.template)}</p></Panel> : null}
      {campaign.email ? <Panel title="The email"><p className="text-sm font-medium wrap-anywhere">{campaign.email.subject}</p><p className="whitespace-pre-wrap text-sm wrap-anywhere">{campaign.email.body}</p></Panel> : null}
      {campaign.state === 'DRAFT' ? <Draft campaign={campaign} onChange={onChange} onGone={onBack} /> : <Outcome campaign={campaign} />}
    </div>
  );
}

/** Before anything is sent: how many people, what it costs, and one clear yes. */
function Draft({ campaign, onChange, onGone }: { campaign: Campaign; onChange: () => void; onGone: () => void }) {
  const preview = usePreview(campaign.id);
  const act = useCampaignAction(campaign.id);
  const remove = useRemoveCampaign();
  const { confirm, confirmDialog } = useConfirm();
  const approve = async (people: number, cost: string | null) => {
    const price = cost === null ? '' : ` It costs about ${formatMoney(Number(cost))}.`;
    if (!(await confirm({ title: `Send it to ${people} people?`, description: `${campaign.startAt ? `Sending starts ${whenText(campaign.startAt)}` : 'Sending starts at once'}, in working hours.${price} A message that has gone cannot be called back.`, confirmLabel: 'Approve and send' }))) return;
    act.mutate({ action: 'approve', body: { people, cost } }, { onSuccess: () => toast.success(campaign.startAt ? 'Approved. It starts at the time you chose.' : 'Approved. It is being sent now.'), onError: (error) => { failed(error, 'Could not start it'); void preview.refetch(); } });
  };
  return (
    <Panel title={`Who gets it${campaign.segment ? `: ${campaign.segment.name}` : ''}`} action={<div className="flex gap-2"><Button type="button" size="sm" variant="ghost" onClick={onChange}>Change</Button><Button type="button" size="sm" variant="ghost" loading={remove.isPending} onClick={() => remove.mutate(campaign.id, { onSuccess: onGone, onError: (error) => failed(error, 'Could not delete it') })}>Delete the draft</Button></div>}>
      <QueryState query={preview} what="people" rows={2} cols={2} isEmpty={() => false}>
        {(data) => (
          <div className="space-y-3 text-sm">
            <Facts rows={[
              { label: 'People in the group', value: String(data.customers) },
              { label: 'Get the message', value: String(data.people) },
              ...(campaign.channel === 'EMAIL' ? [] : [{ label: 'Cost', value: data.cost === null ? null : `About ${formatMoney(Number(data.cost))}`, missing: 'Not known yet' }]),
              { label: 'Starts', value: campaign.startAt ? whenText(campaign.startAt) : null },
              { label: 'Time', value: data.people > data.aDay ? `About ${Math.ceil(data.people / data.aDay)} days, ${data.aDay} people a day` : 'Within a day, in working hours' },
            ]} />
            {whyWithout(data, campaign.channel).map((why) => <p key={why} className="text-muted-foreground">{why}</p>)}
            {data.problem ? <Notice warn>{data.problem}</Notice> : campaign.mayApprove ? <Button type="button" loading={act.isPending} onClick={() => void approve(data.people, data.cost)}>Approve and send</Button>
              : <Notice>Somebody who may change the CRM settings has to approve it.</Notice>}
          </div>
        )}
      </QueryState>
      {confirmDialog}
    </Panel>
  );
}

function Outcome({ campaign }: { campaign: Campaign }) {
  const result = useResult(campaign.id, campaign.state === 'RUNNING');
  const act = useCampaignAction(campaign.id);
  const press = (action: 'stop' | 'restart') => act.mutate({ action }, { onError: (error) => failed(error, 'That did not work') });
  return (
    <Panel title="What came of it" action={campaign.state === 'RUNNING' || campaign.state === 'SCHEDULED' ? <Button type="button" size="sm" variant="destructive" loading={act.isPending} onClick={() => press('stop')}>Stop</Button>
      : campaign.state === 'STOPPED' && campaign.mayApprove ? <Button type="button" size="sm" loading={act.isPending} onClick={() => press('restart')}>Go on</Button> : null}>
      {campaign.state === 'SCHEDULED' && campaign.startAt ? <Notice title={`It starts ${whenText(campaign.startAt)}`}>Whoever says no until then gets nothing.</Notice> : null}
      {campaign.state === 'STOPPED' ? <Notice warn title="It is stopped">{campaign.stopReason}</Notice> : null}
      <QueryState query={result} what="result" rows={4} cols={2} isEmpty={() => false}>
        {({ people, reasons, leads, toLeads, became, deals, sales, counted }) => (
          <div className="mt-3 space-y-4 text-sm">
            <Facts rows={[
              { label: 'Still to be sent', value: people.waiting > 0 ? String(people.waiting) : null }, { label: 'Sent', value: String(people.sent) }, ...(campaign.channel === 'EMAIL' ? [{ label: 'Came back', value: String(people.cameBack ?? 0) }] : [{ label: 'Delivered', value: String(people.delivered) }, { label: 'Read, at least', value: String(people.read) }]),
              { label: 'Answered', value: String(people.answered) }, { label: 'Asked for no more', value: String(people.stopped) }, { label: 'New leads', value: String(leads) }, { label: 'Became customers', value: toLeads ? String(became ?? 0) : null }, { label: 'Deals', value: deals.count === 0 ? '0' : `${deals.count}, ${deals.won} of them won` },
              { label: 'Sales', value: `${formatMoney(Number(sales.value))} from ${sales.count} invoices` }, { label: 'Cost', value: campaign.cost === null ? null : `About ${formatMoney(Number(campaign.cost))} for all ${campaign.people}` },
            ]} />
            {reasons.length > 0 ? <div><p className="font-medium">Not sent</p><ul className="list-disc pl-5 text-muted-foreground">{reasons.map((one) => <li key={one.note}>{one.people} {one.people === 1 ? 'person' : 'people'}: {one.note}</li>)}</ul></div> : null}
            {sales.invoices.length > 0 ? (
              <details><summary className="cursor-pointer font-medium">The invoices</summary>
                <ul className="mt-2 space-y-1">{sales.invoices.map((one) => <li key={one.id}>{one.number}, {dayText(one.date)}, {one.customer}: {formatMoney(Number(one.value))}</li>)}</ul>
                {sales.count > sales.invoices.length ? <p className="text-muted-foreground">The newest {sales.invoices.length} of {sales.count}.</p> : null}
              </details>
            ) : null}
            <p className="text-xs text-muted-foreground">{counted}</p>
          </div>
        )}
      </QueryState>
    </Panel>
  );
}
