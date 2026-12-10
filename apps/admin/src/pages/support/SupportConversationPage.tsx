import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import clsx from 'clsx';
import { api, errorMessage, unwrap } from '@/lib/api';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineError } from '@/components/ui/InlineError';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { buttonClass } from '@/components/ui/button';
import { useToast } from '@/components/ui/Toast';
import { planLabel } from '@/lib/enterprise-api';
import { useSession } from '@/lib/session';
import { SUPPORT_CATEGORIES, SUPPORT_MESSAGE_MAX, supportApi, type SupportDetail, type SupportPriority, type SupportStatus } from '@/lib/support-api';
import { PriorityBadge, SlaTimer, STATUS_LABEL, statusTone, timeAgo } from './support-ui';

/** An open conversation checks for new messages every 3 seconds while the tab is visible. */
export const CONVERSATION_POLL_MS = 3_000;
const PRIORITIES: SupportPriority[] = ['URGENT', 'HIGH', 'NORMAL', 'LOW'];
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

const SENDER_LABEL = { USER: 'Customer', BOT: 'Assistant (AI)', AGENT: 'SoftDigit team', SYSTEM: '' } as const;
const EVENT_LABEL: Record<string, string> = {
  created: 'Conversation started',
  status_changed: 'Status changed',
  assigned: 'Assignment changed',
  note_added: 'Internal note added',
  updated: 'Details changed',
  rated: 'Customer rated it',
  bot_reply_discarded: 'Assistant reply discarded',
  purged: 'Messages deleted (retention)',
};

type Pending = null | 'handBack' | 'resolve' | 'claim';

/**
 * One support conversation: the transcript, the reply box (once you hold it), internal notes, the customer's context
 * and the timeline. Notes are only ever shown here; the customer never sees them.
 */
export function SupportConversationPage() {
  const { id = '' } = useParams();
  const toast = useToast();
  const client = useQueryClient();
  const me = useSession((s) => s.user?.id ?? null);
  const detail = useQuery({ queryKey: ['support', 'detail', id], queryFn: () => supportApi.detail(id), enabled: Boolean(id) });
  const data = detail.data;

  // Cheap poll: messages after the newest one we have, plus the version. Anything new reloads the full view.
  const lastId = data?.messages.at(-1)?.id;
  const version = data?.conversation.version;
  useQuery({
    queryKey: ['support', 'poll', id, lastId, version],
    enabled: Boolean(data),
    refetchInterval: CONVERSATION_POLL_MS,
    queryFn: async () => {
      const res = unwrap<{ conversation: { version: number }; messages: unknown[] }>(
        (await api.get(`/platform/support/conversations/${encodeURIComponent(id)}/messages`, { params: lastId ? { after: lastId } : {} })).data,
      );
      if (res.messages.length > 0 || res.conversation.version !== version) void client.invalidateQueries({ queryKey: ['support', 'detail', id] });
      return res.conversation.version;
    },
  });

  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['support', 'detail', id] });
    void client.invalidateQueries({ queryKey: ['support', 'counts'] });
    void client.invalidateQueries({ queryKey: ['support', 'list'] });
  };
  const action = useMutation({
    mutationFn: (fn: () => Promise<void>) => fn(),
    onSuccess: refresh,
    onError: (err) => {
      toast.show(errorMessage(err), 'error');
      refresh();
    },
  });
  const [pending, setPending] = useState<Pending>(null);
  const [resolution, setResolution] = useState('');
  const run = (fn: () => Promise<void>, done?: string) =>
    action.mutate(fn, {
      onSuccess: () => {
        setPending(null);
        if (done) toast.show(done, 'success');
      },
    });

  if (detail.isPending) return <Skeleton className="h-96 w-full" />;
  if (detail.error || !data) return <InlineError error={detail.error} onRetry={() => void detail.refetch()} />;

  const conv = data.conversation;
  const status: SupportStatus = conv.status;
  const heldByYou = conv.heldByYou;
  const heldByOther = Boolean(conv.assigneeId && !heldByYou && (status === 'HUMAN' || status === 'PENDING_CUSTOMER'));
  const canTake = !heldByYou && !heldByOther && ['BOT', 'WAITING_HUMAN', 'HUMAN', 'PENDING_CUSTOMER'].includes(status);
  const canReply = heldByYou && (status === 'HUMAN' || status === 'PENDING_CUSTOMER');
  const finished = status === 'RESOLVED' || status === 'CLOSED';

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link to="/support" className="text-sm text-slate-600 underline-offset-2 hover:underline">
            Support
          </Link>
          <h1 className="mt-1 truncate text-2xl font-semibold">{conv.subject || '(no subject)'}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <StatusBadge status={status} tone={statusTone(status)} label={STATUS_LABEL[status]} />
            <PriorityBadge priority={conv.priority} />
            <SlaTimer item={conv} />
            <span>{heldByYou ? 'You hold this chat' : conv.assignee ? `Held by ${conv.assignee.name ?? 'another admin'}` : 'Not held'}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canTake && (
            <button type="button" className={buttonClass('primary', 'sm')} disabled={action.isPending} onClick={() => run(() => supportApi.takeOver(id), 'You hold this chat')}>
              Take over
            </button>
          )}
          {heldByOther && (
            <button type="button" className={buttonClass('secondary', 'sm')} disabled={action.isPending} onClick={() => setPending('claim')}>
              Reassign to me
            </button>
          )}
          {heldByYou && !finished && (
            <button type="button" className={buttonClass('secondary', 'sm')} disabled={action.isPending} onClick={() => setPending('handBack')}>
              Hand back to assistant
            </button>
          )}
          {!finished && (
            <button type="button" className={buttonClass('secondary', 'sm')} disabled={action.isPending || heldByOther} onClick={() => setPending('resolve')}>
              Resolve
            </button>
          )}
          {status === 'RESOLVED' && (
            <button type="button" className={buttonClass('secondary', 'sm')} disabled={action.isPending} onClick={() => run(() => supportApi.reopen(id), 'Reopened')}>
              Reopen
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          <Transcript data={data} />
          {canReply ? (
            <ReplyBox conversationId={id} onSent={refresh} />
          ) : (
            !finished && (
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                {heldByOther ? 'Another admin holds this chat. Reassign it to yourself to reply.' : 'Take over this chat to reply. The assistant stops answering once you do.'}
              </p>
            )
          )}
        </div>
        <aside className="space-y-4">
          <ContextPanel data={data} />
          <DetailsPanel data={data} busy={action.isPending} onChange={(body) => run(() => supportApi.update(id, body))} />
          <NotesPanel conversationId={id} data={data} onAdded={refresh} />
          <Timeline data={data} me={me} />
        </aside>
      </div>

      {pending === 'handBack' && (
        <ConfirmDialog title="Hand back to the assistant?" confirmLabel="Hand back" busy={action.isPending} error={action.isError ? errorMessage(action.error) : null} onCancel={() => setPending(null)} onConfirm={() => run(() => supportApi.handBack(id), 'Handed back')}>
          The assistant answers the customer's next message, and the chat is no longer held by you. The customer can still ask for a person.
        </ConfirmDialog>
      )}
      {pending === 'resolve' && (
        <ConfirmDialog title="Resolve this conversation?" confirmLabel="Resolve" busy={action.isPending} error={action.isError ? errorMessage(action.error) : null} onCancel={() => setPending(null)} onConfirm={() => run(() => supportApi.resolve(id, resolution || undefined), 'Resolved')}>
          <p>The customer is told it is resolved and can reopen it for a few days.</p>
          <label className="mt-3 block text-sm">
            <span className="text-xs font-medium text-slate-600">Resolution category (optional)</span>
            <select value={resolution} onChange={(e) => setResolution(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5">
              <option value="">None</option>
              {SUPPORT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </ConfirmDialog>
      )}
      {pending === 'claim' && me && (
        <ConfirmDialog
          title="Reassign this chat to you?"
          confirmLabel="Reassign to me"
          reason={{ label: 'Why (recorded in the audit trail)', required: true, maxLength: 300 }}
          busy={action.isPending}
          error={action.isError ? errorMessage(action.error) : null}
          onCancel={() => setPending(null)}
          onConfirm={(reason) => run(() => supportApi.assign(id, me, reason), 'You hold this chat')}
        >
          {conv.assignee?.name ?? 'Another admin'} holds this chat. They will no longer be able to reply in it.
        </ConfirmDialog>
      )}
    </section>
  );
}

function Transcript({ data }: { data: SupportDetail }) {
  const end = useRef<HTMLDivElement>(null);
  const count = data.messages.length;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [count]);
  if (data.conversation.status === 'CLOSED' && count === 0) {
    return <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">The messages of this conversation were deleted under the retention policy.</p>;
  }
  return (
    <div className="max-h-[60vh] space-y-3 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4" aria-label="Transcript">
      {data.messages.map((m) =>
        m.sender === 'SYSTEM' ? (
          <p key={m.id} className="text-center text-xs text-slate-500">
            {m.body} · {timeAgo(m.createdAt)}
          </p>
        ) : (
          <div key={m.id} className={clsx('flex flex-col', m.sender === 'USER' ? 'items-start' : 'items-end')}>
            <span className="mb-0.5 text-xs text-slate-500">
              {m.sender === 'AGENT' && m.authorName ? m.authorName : SENDER_LABEL[m.sender]} · <span title={new Date(m.createdAt).toLocaleString()}>{timeAgo(m.createdAt)}</span>
            </span>
            <p className={clsx('max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm', m.sender === 'USER' ? 'bg-slate-100' : m.sender === 'AGENT' ? 'bg-slate-900 text-white' : 'border border-slate-200')}>{m.body}</p>
            {m.citations.length > 0 && <span className="mt-0.5 text-xs text-slate-500">Help articles: {m.citations.join(', ')}</span>}
          </div>
        ),
      )}
      <div ref={end} />
    </div>
  );
}

function ReplyBox({ conversationId, onSent }: { conversationId: string; onSent: () => void }) {
  const [text, setText] = useState('');
  const key = useRef(newKey());
  const canned = useQuery({ queryKey: ['support', 'canned'], queryFn: supportApi.cannedReplies, staleTime: 60_000 });
  const send = useMutation({
    // The same key until the reply is saved: a retry after a lost response does not send it twice.
    mutationFn: () => supportApi.reply(conversationId, text.trim(), key.current),
    onSuccess: () => {
      setText('');
      key.current = newKey();
      onSent();
    },
  });
  return (
    <form
      className="space-y-2 rounded-xl border border-slate-200 bg-white p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) send.mutate();
      }}
    >
      <label htmlFor="support-reply" className="text-xs font-medium text-slate-600">
        Reply to the customer
      </label>
      <textarea id="support-reply" value={text} onChange={(e) => setText(e.target.value)} maxLength={SUPPORT_MESSAGE_MAX} rows={4} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
      {send.isError && (
        <p role="alert" className="text-sm text-red-700">
          {errorMessage(send.error)} Your reply is kept; send it again.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-sm">
          <span className="sr-only">Insert a canned reply</span>
          <select
            value=""
            onChange={(e) => {
              const pick = canned.data?.find((r) => r.id === e.target.value);
              if (pick) setText((t) => (t ? `${t}\n\n${pick.body}` : pick.body));
            }}
            className="rounded-md border border-slate-300 px-2 py-1.5"
            disabled={!canned.data?.length}
          >
            <option value="">{canned.data?.length ? 'Insert a canned reply…' : 'No canned replies'}</option>
            {canned.data?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClass('primary', 'sm')} disabled={!text.trim() || send.isPending}>
          {send.isPending ? 'Sending…' : 'Send reply'}
        </button>
      </div>
    </form>
  );
}

function ContextPanel({ data }: { data: SupportDetail }) {
  const { company } = data.conversation;
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <h2 className="text-sm font-semibold">Customer</h2>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-slate-500">Name</dt>
        <dd>{data.customer.name ?? '–'}</dd>
        <dt className="text-slate-500">Email</dt>
        <dd className="break-all">{data.customer.email}</dd>
        <dt className="text-slate-500">Role</dt>
        <dd>{data.customer.role ?? '–'}</dd>
        <dt className="text-slate-500">Earlier chats</dt>
        <dd>{data.customer.previousConversations}</dd>
        <dt className="text-slate-500">Company</dt>
        <dd>
          <Link to={`/tenants/${company.id}`} className="underline underline-offset-2">
            {company.companyName}
          </Link>
          {company.companyCode ? ` (${company.companyCode})` : ''}
        </dd>
        <dt className="text-slate-500">Plan</dt>
        <dd>{planLabel(company.subscriptionPlan)}</dd>
        <dt className="text-slate-500">Subscription</dt>
        <dd>{company.subscriptionStatus?.toLowerCase() ?? '–'}</dd>
        {company.trialEndsAt && (
          <>
            <dt className="text-slate-500">Trial ends</dt>
            <dd>{new Date(company.trialEndsAt).toLocaleDateString()}</dd>
          </>
        )}
        {!company.isActive && (
          <>
            <dt className="text-slate-500">Company</dt>
            <dd className="text-amber-700">Inactive</dd>
          </>
        )}
        {data.conversation.rating && (
          <>
            <dt className="text-slate-500">Rating</dt>
            <dd>
              {data.conversation.rating} of 5{data.conversation.ratingComment ? `: ${data.conversation.ratingComment}` : ''}
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}

function DetailsPanel({ data, busy, onChange }: { data: SupportDetail; busy: boolean; onChange: (body: { priority?: SupportPriority; category?: string | null }) => void }) {
  const conv = data.conversation;
  return (
    <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <h2 className="text-sm font-semibold">Details</h2>
      <label className="block">
        <span className="text-xs font-medium text-slate-600">Priority</span>
        <select value={conv.priority} disabled={busy} onChange={(e) => onChange({ priority: e.target.value as SupportPriority })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5">
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p.toLowerCase()}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="text-xs font-medium text-slate-600">Category</span>
        <select value={conv.category ?? ''} disabled={busy} onChange={(e) => onChange({ category: e.target.value || null })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5">
          <option value="">None</option>
          {SUPPORT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

function NotesPanel({ conversationId, data, onAdded }: { conversationId: string; data: SupportDetail; onAdded: () => void }) {
  const [text, setText] = useState('');
  const add = useMutation({
    mutationFn: () => supportApi.note(conversationId, text.trim()),
    onSuccess: () => {
      setText('');
      onAdded();
    },
  });
  return (
    <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/50 p-4 text-sm">
      <h2 className="text-sm font-semibold">Internal notes</h2>
      <p className="text-xs text-slate-600">Only admins see these. The customer never does.</p>
      {data.notes.map((n) => (
        <div key={n.id} className="rounded-md bg-white p-2">
          <p className="whitespace-pre-wrap break-words">{n.body}</p>
          <p className="mt-1 text-xs text-slate-500">
            {n.authorName ?? 'Admin'} · {timeAgo(n.createdAt)}
          </p>
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) add.mutate();
        }}
        className="space-y-2"
      >
        <label htmlFor="support-note" className="sr-only">
          New internal note
        </label>
        <textarea id="support-note" value={text} onChange={(e) => setText(e.target.value)} maxLength={SUPPORT_MESSAGE_MAX} rows={2} placeholder="Add a note for admins" className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5" />
        {add.isError && (
          <p role="alert" className="text-xs text-red-700">
            {errorMessage(add.error)}
          </p>
        )}
        <button type="submit" className={buttonClass('secondary', 'sm')} disabled={!text.trim() || add.isPending}>
          Add note
        </button>
      </form>
    </section>
  );
}

function Timeline({ data, me }: { data: SupportDetail; me: string | null }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <h2 className="text-sm font-semibold">Timeline</h2>
      <ol className="mt-2 space-y-1.5">
        {data.events.map((e) => {
          const d = e.data ?? {};
          const detail = e.type === 'status_changed' ? `${String(d.from ?? '').replace(/_/g, ' ').toLowerCase()} → ${String(d.to ?? '').replace(/_/g, ' ').toLowerCase()}` : '';
          return (
            <li key={e.id} className="text-xs text-slate-600">
              <span className="font-medium text-slate-800">{EVENT_LABEL[e.type] ?? e.type}</span>
              {detail && ` (${detail})`}
              {e.actorId ? ` · ${e.actorId === me ? 'you' : (e.actorName ?? 'someone')}` : ''} · {timeAgo(e.createdAt)}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
