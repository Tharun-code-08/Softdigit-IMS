import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { EmptyState, PageHeader, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Leads } from '@/components/ui/icons';
import { useCrmAccess } from '@/features/crm/access';
import { Avatar, Chips } from '@/features/crm/components/bits';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { useSetup } from '@/features/crm/hooks';
import { ChatList } from '@/features/crm/inbox/ChatList';
import { ChatSide } from '@/features/crm/inbox/ChatSide';
import { ChatThread } from '@/features/crm/inbox/ChatThread';
import { useChat, useChatState, useChatSummary, useChats } from '@/features/crm/inbox/hooks';
import { ArticlesDialog } from '@/features/crm/inbox/Articles';
import { QuickRepliesDialog } from '@/features/crm/inbox/QuickReplies';
import type { Chat, ChatFilters, ChatState } from '@/features/crm/types';
import { CHANNEL_NAME, count } from '@/features/crm/words';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';

const VIEWS = [{ value: 'all', label: 'All' }, { value: 'mine', label: 'Mine' }, { value: 'unassigned', label: 'Unassigned' }] as const;
const STATES = [{ value: 'OPEN', label: 'Open' }, { value: 'PENDING', label: 'Pending' }, { value: 'RESOLVED', label: 'Resolved' }] as const;

export function InboxPage() {
  const off = useSetup().data?.document.features.inbox === false;
  if (!off) return <Inbox />;
  return <AppLayout><PageHeader title="Inbox" /><SwitchedOff what="The WhatsApp inbox" /></AppLayout>;
}

function Inbox() {
  const { id = '' } = useParams();
  const access = useCrmAccess();
  const [filters, setFilters] = useState<ChatFilters>({ view: 'all', state: 'OPEN', q: '' });
  const [page, setPage] = useState(1);
  const [replies, setReplies] = useState(false);
  const withArticles = useSetup().data?.document.features.articles === true;
  const [articles, setArticles] = useState(false);
  const chats = useChats(filters, page);
  const summary = useChatSummary();
  const change = (patch: Partial<ChatFilters>) => { setFilters((now) => ({ ...now, ...patch })); setPage(1); };
  const counts = summary.data;
  return (
    <AppLayout>
      <PageHeader title="Inbox" description={counts ? `${count(counts.waiting, 'chat')} waiting, ${count(counts.sentThisMonth, 'message')} sent this month` : 'Your WhatsApp messages and mail'}>
        {withArticles ? <Button type="button" variant="outline" onClick={() => setArticles(true)}>Help articles</Button> : null}
        {access.manage || access.company ? <Button type="button" variant="outline" onClick={() => setReplies(true)}>Quick replies</Button> : null}
      </PageHeader>
      <div className="grid items-start gap-3 lg:grid-cols-3">
        <Card className={cn('min-w-0 overflow-hidden', id && 'hidden lg:block')}>
          <div className="space-y-2 border-b border-border p-3">
            <Input aria-label="Search chats" type="search" value={filters.q} placeholder="Name, number or words" onChange={(event) => change({ q: event.target.value })} />
            <Chips quiet label="Whose chats" options={VIEWS.map((one) => (one.value === 'unassigned' && counts?.unassigned ? { ...one, label: `Unassigned ${counts.unassigned}` } : one))} value={filters.view} onChange={(view) => change({ view })} />
            <Chips quiet label="State" options={STATES} value={filters.state} onChange={(state) => change({ state })} />
          </div>
          <QueryState query={chats} what="chats" rows={6} cols={1} isEmpty={(data) => data.items.length === 0} empty={<EmptyState icon={Leads} title="No chats here" description="Messages to your WhatsApp number, and mail where that is on, show up here." />}>
            {(data) => (
              <>
                <ChatList chats={data.items} openId={id} />
                {data.total > data.limit ? (
                  <div className="flex items-center justify-between gap-2 border-t border-border p-2 text-sm">
                    <Button type="button" size="sm" variant="ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</Button>
                    <span className="text-muted-foreground">{page} of {Math.ceil(data.total / data.limit)}</span>
                    <Button type="button" size="sm" variant="ghost" disabled={page * data.limit >= data.total} onClick={() => setPage(page + 1)}>Older</Button>
                  </div>
                ) : null}
              </>
            )}
          </QueryState>
        </Card>
        {id ? <OpenChat key={id} id={id} /> : <Card className="hidden p-6 text-sm text-muted-foreground lg:col-span-2 lg:block">Choose a chat on the left.</Card>}
      </div>
      {articles ? <ArticlesDialog onClose={() => setArticles(false)} /> : null}
      {replies ? <QuickRepliesDialog onClose={() => setReplies(false)} /> : null}
    </AppLayout>
  );
}

function OpenChat({ id }: { id: string }) {
  const chat = useChat(id);
  return (
    <QueryState query={chat} what="chat" rows={8} cols={1} isEmpty={() => false}>
      {(data) => (
        <div className="flex min-w-0 flex-col gap-3 lg:col-span-2 xl:flex-row xl:items-start">
          <Card className="min-w-0 flex-1 overflow-hidden">
            <ChatHead chat={data} />
            <ChatThread key={data.id} chat={data} />
          </Card>
          <div className="min-w-0 xl:w-64 xl:shrink-0"><ChatSide chat={data} /></div>
        </div>
      )}
    </QueryState>
  );
}

function ChatHead({ chat }: { chat: Chat }) {
  const access = useCrmAccess();
  const setState = useChatState(chat.id);
  const to = (state: ChatState) => setState.mutate(state, { onError: (error) => toast.error(getApiErrorMessage(error, 'Could not change the chat')) });
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
      <Button asChild size="sm" variant="ghost" className="lg:hidden"><Link to="/crm/inbox">Back</Link></Button>
      <Avatar name={chat.name} />
      <div className="min-w-40 flex-1">
        <h2 className="truncate text-sm font-semibold">{chat.name}</h2>
        <p className="truncate text-xs text-muted-foreground">{[chat.phone, CHANNEL_NAME[chat.channel], chat.shop?.name ?? 'No shop yet'].filter(Boolean).join(' · ')}</p>
      </div>
      {access.write && !chat.handedOver ? (
        <div className="flex flex-wrap gap-2">
          {chat.state === 'OPEN' ? <Button type="button" size="sm" variant="outline" onClick={() => to('PENDING')}>Pending</Button> : <Button type="button" size="sm" variant="outline" onClick={() => to('OPEN')}>Open again</Button>}
          {chat.state === 'RESOLVED' ? null : <Button type="button" size="sm" onClick={() => to('RESOLVED')}>Resolve</Button>}
        </div>
      ) : null}
    </div>
  );
}

export default InboxPage;
