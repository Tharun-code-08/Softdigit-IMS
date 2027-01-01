import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { Avatar } from '../components/bits';
import type { ChatRow } from '../types';
import { agoText } from '../when';

/** What the last message was, in a line. */
export function lastLine(last: ChatRow['last']): string {
  if (!last) return 'No message yet';
  const words = last.body || { image: 'Photo', document: 'File', audio: 'Voice message', video: 'Video', sticker: 'Sticker' }[last.kind] || 'Message';
  return last.direction === 'OUT' ? `You: ${words}` : last.direction === 'NOTE' ? `Note: ${words}` : words;
}

export function ChatList({ chats, openId }: { chats: ChatRow[]; openId: string }) {
  return (
    <ul className="divide-y divide-border">
      {chats.map((chat) => (
        <li key={chat.id}>
          <Link to={`/crm/inbox/${chat.id}`} aria-current={chat.id === openId ? 'true' : undefined} className={cn('flex gap-3 px-3 py-2.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring', chat.id === openId ? 'bg-accent' : 'hover:bg-muted/60')}>
            <Avatar name={chat.name} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className="truncate text-sm font-semibold">{chat.name}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{agoText(chat.lastMessageAt)}</span>
              </span>
              <span className="block truncate text-sm text-muted-foreground">{lastLine(chat.last)}</span>
              <span className="mt-1 flex flex-wrap gap-1">
                {chat.waitingSince ? <Badge variant="warning">Waiting</Badge> : null}
                {chat.channel === 'EMAIL' ? <Badge variant="info">Email</Badge> : chat.channel === 'WEBSITE' ? <Badge variant="info">Website</Badge> : null}
                {!chat.owner ? <Badge variant="outline">Unassigned</Badge> : null}
                {chat.isCustomer ? <Badge variant="secondary">Customer</Badge> : null}
                {chat.handedOver ? <Badge variant="outline">Handed over</Badge> : null}
                {chat.labels.map((label) => <Badge key={label} variant="secondary">{label}</Badge>)}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
