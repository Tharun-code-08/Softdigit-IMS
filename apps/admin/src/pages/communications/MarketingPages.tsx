import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EmptyRow, ReasonedAction, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatTile } from '@/components/ui/StatTile';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import {
  EMPTY_FIELDS,
  LIMITS,
  SEGMENTS,
  SEGMENT_LABEL,
  STATUS_TONE,
  draftOf,
  fieldsOf,
  marketingApi,
  percent,
  validateFields,
  type Campaign,
  type CampaignDetail,
  type DraftFields,
  type Readiness,
} from '@/lib/marketing-api';
import { when } from '@/lib/ops-api';
import { Select } from '@/components/ui/Select';
import { rowOpenProps } from '@/lib/row-open';

const inputClass = 'mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-ring focus:outline-none';
const STATUS_LABEL = { DRAFT: 'Draft', SENDING: 'Sending', PAUSED: 'Paused', SENT: 'Finished', CANCELLED: 'Cancelled' } as const;

function StatusPill({ status }: { status: Campaign['status'] }) {
  return <StatusBadge status={status} tone={STATUS_TONE[status]} label={STATUS_LABEL[status]} />;
}

/** What is missing before a campaign can be tested or sent, and whether the kill switch is on. */
function ReadinessNotice({ readiness }: { readiness: Readiness }) {
  if (readiness.canSend) return null;
  return (
    <div role="status" className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <p className="font-medium">{readiness.setupProblems.length > 0 ? 'Campaign email is not set up yet' : 'Sending campaigns is switched off'}</p>
      {readiness.setupProblems.length > 0 ? (
        <ul className="mt-1 list-disc pl-5">
          {readiness.setupProblems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1">
          Drafts, previews and test emails to the team work. A real send stays blocked until <code>MARKETING_SEND_ENABLED</code> is set to <code>true</code> on the server.
        </p>
      )}
    </div>
  );
}

function useReadiness() {
  return useQuery({ queryKey: ['marketing', 'settings'], queryFn: marketingApi.settings });
}

/** All campaigns, newest first, with how each is going. */
export function CampaignsPage() {
  const navigate = useNavigate();
  const readiness = useReadiness();
  const list = useQuery({ queryKey: ['marketing', 'campaigns'], queryFn: marketingApi.list });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Campaigns"
        description="News and offers written here and sent only to people who asked for them. Everything else the product sends by itself is under Automated emails."
        actions={
          <Link to="/communications/campaigns/new" className={buttonClass('primary')}>
            New campaign
          </Link>
        }
      />
      {readiness.data && <ReadinessNotice readiness={readiness.data} />}
      {list.isError ? (
        <InlineError error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Table
          caption="Campaigns"
          head={
            <>
              <th className={th}>Campaign</th>
              <th className={th}>For</th>
              <th className={th}>Status</th>
              <th className={thNum}>People</th>
              <th className={thNum}>Delivered</th>
              <th className={th}>Started</th>
            </>
          }
        >
          {list.isPending ? (
            <EmptyRow cols={6}>Loading…</EmptyRow>
          ) : list.data.length === 0 ? (
            <EmptyRow cols={6}>No campaigns yet. Write the first one with New campaign.</EmptyRow>
          ) : (
            list.data.map((c) => (
              <tr key={c.id} {...rowOpenProps(() => navigate(`/communications/campaigns/${c.id}`))}>
                <td className={td}>
                  <Link to={`/communications/campaigns/${c.id}`} className="font-medium text-sky-700 hover:underline">
                    {c.name}
                  </Link>
                  <p className="text-xs text-slate-500">{c.subject}</p>
                </td>
                <td className={td}>{SEGMENT_LABEL[c.segment]}</td>
                <td className={td}>
                  <StatusPill status={c.status} />
                </td>
                <td className={tdNum}>{c.status === 'DRAFT' ? '–' : c.recipientCount}</td>
                <td className={tdNum}>{c.status === 'DRAFT' ? '–' : c.counts.delivered}</td>
                <td className={td}>{c.startedAt ? when(c.startedAt) : 'not yet'}</td>
              </tr>
            ))
          )}
        </Table>
      )}
    </div>
  );
}

/** The emails the product sends by itself. Read only: they are built into the product, not written here. */
export function AutomatedEmailsPage() {
  const list = useQuery({ queryKey: ['marketing', 'automated'], queryFn: marketingApi.automated });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Automated emails"
        description="What goes out on its own, and when. Product tips respect each person's own choice; billing and account mail always goes. To change one, ask for a code change: nothing here is editable."
      />
      {list.isError ? (
        <InlineError error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Table
          caption="Automated emails"
          head={
            <>
              <th className={th}>Email</th>
              <th className={th}>Goes to</th>
              <th className={th}>When</th>
              <th className={th}>Kind</th>
            </>
          }
        >
          {list.isPending ? (
            <EmptyRow cols={4}>Loading…</EmptyRow>
          ) : (
            list.data.map((e) => (
              <tr key={e.key}>
                <td className={td}>{e.title}</td>
                <td className={td}>{e.audience}</td>
                <td className={td}>{e.when}</td>
                <td className={td}>
                  <StatusBadge status={e.kind} tone={e.kind === 'Product tip' ? 'info' : 'neutral'} label={e.kind} />
                </td>
              </tr>
            ))
          )}
        </Table>
      )}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="font-medium text-slate-900">{label}</span>
      {hint && <span className="ml-2 text-slate-500">{hint}</span>}
      {children}
    </label>
  );
}

/** How many people the chosen segment would reach right now. */
function AudienceLine({ segment }: { segment: DraftFields['segment'] }) {
  const audience = useQuery({ queryKey: ['marketing', 'audience', segment], queryFn: () => marketingApi.audience(segment) });
  if (audience.isPending) return <Skeleton className="mt-1 h-4 w-48" />;
  if (audience.isError) return <p className="mt-1 text-sm text-red-700">Could not count the audience.</p>;
  return (
    <p className="mt-1 text-sm text-slate-600">
      Right now this reaches <strong className="tabular-nums text-slate-900">{audience.data.count}</strong> {audience.data.count === 1 ? 'person' : 'people'}.
    </p>
  );
}

/** The writing form for a draft. The server checks the same limits again. */
function CampaignForm({ initial, submitLabel, onSubmit, busy, error }: { initial: DraftFields; submitLabel: string; onSubmit: (fields: DraftFields) => void; busy: boolean; error: string | null }) {
  const [fields, setFields] = useState<DraftFields>(initial);
  const [problems, setProblems] = useState<string[]>([]);
  const set = <K extends keyof DraftFields>(key: K, value: DraftFields[K]) => setFields((f) => ({ ...f, [key]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateFields(fields);
    setProblems(found);
    if (found.length === 0) onSubmit(fields);
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-label="Campaign">
      <Field label="Name" hint="Only the team sees this.">
        <input value={fields.name} maxLength={LIMITS.name} onChange={(e) => set('name', e.target.value)} className={inputClass} />
      </Field>
      <div>
        <Field label="Who gets it">
          <Select value={fields.segment} onChange={(e) => set('segment', e.target.value as DraftFields['segment'])} className={inputClass}>
            {SEGMENTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        <p className="mt-1 text-xs text-slate-500">{SEGMENTS.find((s) => s.id === fields.segment)?.hint} People in a workspace that opted out of platform marketing are never included.</p>
        <AudienceLine segment={fields.segment} />
      </div>
      <Field label="Subject" hint={`${fields.subject.length}/${LIMITS.subject}`}>
        <input value={fields.subject} maxLength={LIMITS.subject} onChange={(e) => set('subject', e.target.value)} className={inputClass} />
      </Field>
      <Field label="Preview text" hint="Optional. The grey line after the subject in most inboxes.">
        <input value={fields.preheader} maxLength={LIMITS.preheader} onChange={(e) => set('preheader', e.target.value)} className={inputClass} />
      </Field>
      <Field label="Heading">
        <input value={fields.heading} maxLength={LIMITS.heading} onChange={(e) => set('heading', e.target.value)} className={inputClass} />
      </Field>
      <Field label="Message" hint={`Leave a blank line between paragraphs. Up to ${LIMITS.paragraphs}.`}>
        <textarea value={fields.body} rows={8} onChange={(e) => set('body', e.target.value)} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Button label" hint="Optional">
          <input value={fields.buttonLabel} maxLength={LIMITS.buttonLabel} onChange={(e) => set('buttonLabel', e.target.value)} className={inputClass} />
        </Field>
        <Field label="Button link" hint="https:// only">
          <input value={fields.buttonUrl} maxLength={LIMITS.buttonUrl} inputMode="url" onChange={(e) => set('buttonUrl', e.target.value)} className={inputClass} />
        </Field>
      </div>
      <Field label="Sign-off" hint="Optional, for example the team's name.">
        <input value={fields.closing} maxLength={LIMITS.closing} onChange={(e) => set('closing', e.target.value)} className={inputClass} />
      </Field>
      <p className="text-xs text-slate-500">The footer, the unsubscribe link and the postal address are added to every email automatically and cannot be removed.</p>
      {problems.length > 0 && (
        <ul role="alert" className="list-disc rounded-md border border-red-200 bg-red-50 py-2 pl-7 pr-3 text-sm text-red-800">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className={buttonClass('primary')}>
        {busy ? 'Saving…' : submitLabel}
      </button>
    </form>
  );
}

export function NewCampaignPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const create = useMutation({
    mutationFn: (fields: DraftFields) => marketingApi.create(draftOf(fields)),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['marketing', 'campaigns'] });
      toast.show('Draft saved. Preview it and send yourself a test before it goes to anyone.', 'success');
      navigate(`/communications/campaigns/${created.id}`);
    },
  });
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="New campaign" description="Write it, preview it, send yourself a test. Nothing goes to anyone until you start it." />
      <CampaignForm initial={EMPTY_FIELDS} submitLabel="Save draft" busy={create.isPending} error={create.error ? errorMessage(create.error) : null} onSubmit={(f) => create.mutate(f)} />
    </div>
  );
}

/** The email as people will see it. The page is sandboxed: nothing in it can run. */
function Preview({ campaign }: { campaign: Campaign }) {
  const preview = useQuery({ queryKey: ['marketing', 'preview', campaign.id, campaign.updatedAt], queryFn: () => marketingApi.preview(campaign.id) });
  if (preview.isPending) return <Skeleton className="h-96 w-full" />;
  if (preview.isError) return <InlineError error={preview.error} onRetry={() => void preview.refetch()} />;
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">
        Subject: <strong className="text-slate-900">{preview.data.subject}</strong>
      </p>
      <iframe title="Email preview" sandbox="" srcDoc={preview.data.html} className="h-[34rem] w-full card" />
      <details className="text-sm">
        <summary className="cursor-pointer text-slate-600">Plain-text version</summary>
        <pre className="mt-2 whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-xs text-slate-700">{preview.data.text}</pre>
      </details>
    </div>
  );
}

function TestSend({ campaign, readiness }: { campaign: Campaign; readiness: Readiness | undefined }) {
  const [to, setTo] = useState('');
  const toast = useToast();
  const send = useMutation({
    mutationFn: () => marketingApi.test(campaign.id, to.trim()),
    onSuccess: (result) => toast.show(`Test sent to ${result.to}. Check how it looks in the inbox.`, 'success'),
  });
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (to.trim()) send.mutate();
      }}
    >
      <Field label="Send a test to" hint="A platform admin address that has an account.">
        <input type="email" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} placeholder="you@softdigitconsulting.com" />
      </Field>
      <button type="submit" disabled={!to.trim() || send.isPending || readiness?.canTest === false} className={buttonClass('secondary')}>
        {send.isPending ? 'Sending…' : 'Send test'}
      </button>
      {readiness?.canTest === false && <p className="text-xs text-amber-800">Test emails need the campaign email setup above to be finished.</p>}
      {send.error && (
        <p role="alert" className="text-sm text-red-700">
          {errorMessage(send.error)}
        </p>
      )}
    </form>
  );
}

type Action = 'start' | 'pause' | 'resume' | 'cancel';

function CampaignActions({ campaign, readiness }: { campaign: CampaignDetail; readiness: Readiness | undefined }) {
  const [action, setAction] = useState<Action | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const audience = useQuery({ queryKey: ['marketing', 'audience', campaign.segment], queryFn: () => marketingApi.audience(campaign.segment), enabled: campaign.status === 'DRAFT' && action === 'start', staleTime: 0, gcTime: 0 });
  const done = async (message: string) => {
    await queryClient.invalidateQueries({ queryKey: ['marketing'] });
    toast.show(message, 'success');
    setAction(null);
  };
  const { id, name } = campaign;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {campaign.status === 'DRAFT' && (
          <button type="button" disabled={readiness?.canSend === false} onClick={() => setAction('start')} className={buttonClass('primary')}>
            Send to everyone it is for…
          </button>
        )}
        {campaign.status === 'SENDING' && (
          <button type="button" onClick={() => setAction('pause')} className={buttonClass('secondary')}>
            Pause
          </button>
        )}
        {campaign.status === 'PAUSED' && (
          <button type="button" disabled={readiness?.canSend === false} onClick={() => setAction('resume')} className={buttonClass('primary')}>
            Resume
          </button>
        )}
        {(campaign.status === 'DRAFT' || campaign.status === 'SENDING' || campaign.status === 'PAUSED') && (
          <button type="button" onClick={() => setAction('cancel')} className={buttonClass('danger')}>
            {campaign.status === 'DRAFT' ? 'Cancel this campaign' : 'Stop for good'}
          </button>
        )}
      </div>
      {campaign.status === 'DRAFT' && readiness?.canSend === false && (
        <p className="text-xs text-amber-800">Sending is blocked: see the notice at the top of the page.</p>
      )}

      {action === 'start' && (
        <ReasonedAction
          title={`Send “${name}”?`}
          confirmLabel="Send now"
          reasonLabel="Why are you sending this?"
          requireText={audience.data ? String(audience.data.count) : undefined}
          disabled={!audience.data}
          run={(reason, requestId) => marketingApi.start(id, { reason, requestId, confirmCount: audience.data?.count ?? 0 })}
          onDone={(result) => void done(`Sending to ${result.recipientCount} people.`)}
          onCancel={() => setAction(null)}
        >
          {audience.isPending ? (
            <p>Counting who would get it…</p>
          ) : audience.isError ? (
            <p className="text-red-700">Could not count the audience, so nothing can be sent.</p>
          ) : (
            <div className="space-y-2">
              <p>
                This sends “{campaign.subject}” to <strong>{audience.data.count}</strong> {audience.data.count === 1 ? 'person' : 'people'} ({SEGMENT_LABEL[campaign.segment].toLowerCase()}), about {Math.max(1, Math.ceil(audience.data.count / 5))} seconds of sending. It cannot be recalled once sent.
              </p>
              <p className="text-slate-500">Type the number of people below to confirm you have read it. If the audience changes before you confirm, nothing is sent.</p>
            </div>
          )}
        </ReasonedAction>
      )}
      {action === 'pause' && (
        <ReasonedAction title={`Pause “${name}”?`} confirmLabel="Pause" run={(reason, requestId) => marketingApi.pause(id, { reason, requestId })} onDone={() => void done('Paused. What already went out stays sent.')} onCancel={() => setAction(null)}>
          Emails that have not gone out yet wait until you resume. Emails already sent are not recalled.
        </ReasonedAction>
      )}
      {action === 'resume' && (
        <ReasonedAction title={`Resume “${name}”?`} confirmLabel="Resume" run={(reason, requestId) => marketingApi.resume(id, { reason, requestId })} onDone={() => void done('Sending again.')} onCancel={() => setAction(null)}>
          The people still waiting will get it. Anyone who has since turned news off is skipped.
        </ReasonedAction>
      )}
      {action === 'cancel' && (
        <ReasonedAction
          title={`${campaign.status === 'DRAFT' ? 'Cancel' : 'Stop'} “${name}”?`}
          tone="danger"
          confirmLabel={campaign.status === 'DRAFT' ? 'Cancel campaign' : 'Stop for good'}
          run={(reason, requestId) => marketingApi.cancel(id, { reason, requestId })}
          onDone={() => void done('Cancelled.')}
          onCancel={() => setAction(null)}
        >
          {campaign.status === 'DRAFT' ? 'The draft is kept on record but can never be sent.' : 'Emails that have not gone out yet will never go out. Emails already sent are not recalled. This cannot be undone.'}
        </ReasonedAction>
      )}
    </>
  );
}

function Results({ campaign }: { campaign: CampaignDetail }) {
  const { counts } = campaign;
  const reached = counts.sent + counts.delivered + counts.bounced + counts.complained;
  const waiting = counts.queued + counts.sending;
  return (
    <section aria-label="Results" className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="People" value={campaign.recipientCount} hint={waiting > 0 ? `${waiting} still waiting to go out` : undefined} />
        <StatTile label="Sent" value={reached} hint={percent(reached, campaign.recipientCount) + ' of the audience'} />
        <StatTile label="Delivered" value={counts.delivered} hint={percent(counts.delivered, reached) + ' of those sent'} />
        <StatTile label="Opened" value={campaign.opened} hint={percent(campaign.opened, counts.delivered) + ' of delivered (approximate)'} />
        <StatTile label="Clicked" value={campaign.clicked} hint={percent(campaign.clicked, counts.delivered) + ' of delivered'} />
        <StatTile label="Bounced" value={counts.bounced} />
        <StatTile label="Marked as spam" value={counts.complained} hint={counts.complained > 0 ? 'They are switched off from news and offers' : undefined} />
        <StatTile label="Failed or skipped" value={counts.failed + counts.skipped} hint={`${counts.failed} failed, ${counts.skipped} skipped (turned news off, or cancelled)`} />
      </div>
      <p className="text-xs text-slate-500">Opens are approximate: some mail apps load images in advance, which counts as an open. Clicks are the better signal.</p>
    </section>
  );
}

/** One campaign: a draft is edited here and sent; one that has started shows how it is going. */
export function CampaignPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const readiness = useReadiness();
  const campaign = useQuery({
    queryKey: ['marketing', 'campaign', id],
    queryFn: () => marketingApi.get(id),
    // While it is going out, the numbers move.
    refetchInterval: (query) => (query.state.data?.status === 'SENDING' ? 5000 : false),
  });
  const save = useMutation({
    mutationFn: (fields: DraftFields) => {
      const draft = draftOf(fields);
      return marketingApi.update(id, { ...draft, preheader: draft.preheader ?? null });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['marketing'] });
      toast.show('Draft saved.', 'success');
    },
  });

  if (campaign.isPending) return <Skeleton className="h-64 w-full" />;
  if (campaign.isError) return <InlineError error={campaign.error} onRetry={() => void campaign.refetch()} />;
  const c = campaign.data;
  const draft = c.status === 'DRAFT';
  return (
    <div className="space-y-6">
      <PageHeader
        title={c.name}
        description={
          <>
            <StatusPill status={c.status} /> <span className="ml-2">For {SEGMENT_LABEL[c.segment].toLowerCase()}. Written by {c.createdByEmail}
            {c.sentByEmail ? `, sent by ${c.sentByEmail}` : ''}
            {c.startedAt ? `, started ${when(c.startedAt)}` : ''}
            {c.finishedAt ? `, finished ${when(c.finishedAt)}` : ''}.</span>
          </>
        }
        actions={
          <Link to="/communications/campaigns" className={buttonClass('ghost')}>
            All campaigns
          </Link>
        }
      />
      {readiness.data && draft && <ReadinessNotice readiness={readiness.data} />}
      {!draft && <Results campaign={c} />}
      <CampaignActions campaign={c} readiness={readiness.data} />
      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-label={draft ? 'Write' : 'Content'} className="space-y-6">
          {draft ? (
            <CampaignForm key={c.updatedAt} initial={fieldsOf(c)} submitLabel="Save changes" busy={save.isPending} error={save.error ? errorMessage(save.error) : null} onSubmit={(f) => save.mutate(f)} />
          ) : (
            <div className="space-y-2 text-sm">
              <p className="text-slate-500">A campaign that has started cannot be edited.</p>
              <p>
                <span className="text-slate-500">Subject:</span> {c.subject}
              </p>
              {c.preheader && (
                <p>
                  <span className="text-slate-500">Preview text:</span> {c.preheader}
                </p>
              )}
            </div>
          )}
          {draft && <TestSend campaign={c} readiness={readiness.data} />}
        </section>
        <section aria-label="Preview">
          <h2 className="mb-2 text-sm font-medium text-slate-900">Preview</h2>
          <Preview campaign={c} />
        </section>
      </div>
    </div>
  );
}
