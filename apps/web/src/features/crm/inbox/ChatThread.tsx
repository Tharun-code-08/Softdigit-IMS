import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FilePicker } from '@/components/shared/file-picker';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { Notice } from '../components/bits';
import type { Chat, ChatMessage } from '../types';
import { whenText } from '../when';
import { useSetup } from '../hooks';
import { ArticlesDialog } from './Articles';
import { AiTools, Translation, useAiOn } from './AiTools';
import { fetchChatFile, useAddNote, useQuickReplies, useSendFile, useSendText } from './hooks';
import { SendApproved } from './SendApproved';

const BLOCKED = {
  HANDED_OVER: 'This chat was handed to another shop. You can read your part of it.',
  STOPPED: 'This person asked for no more messages on WhatsApp. They can write START to allow them again.',
  WINDOW_OVER: 'The 24 hours are over. WhatsApp allows only an approved message now. When they write again you can answer freely.',
} as const;

const TICKS: Partial<Record<ChatMessage['status'], string>> = { SENDING: 'Sending…', SENT: '✓ Sent', DELIVERED: '✓✓ Delivered', READ: '✓✓ Read', FAILED: 'Not sent', UNKNOWN: 'Not known if it went' };

/** "You can write freely for 3 h 20 min", or null when that time is over. */
export function timeLeft(until: string | null, now = Date.now()): string | null {
  const ms = until ? new Date(until).getTime() - now : 0;
  if (ms <= 0) return null;
  const minutes = Math.ceil(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return `You can write freely for ${hours > 0 ? `${hours} h ` : ''}${minutes % 60} min`;
}

function FileLink({ chatId, message }: { chatId: string; message: ChatMessage }) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const url = URL.createObjectURL(await fetchChatFile(chatId, message.id));
      const link = document.createElement('a');
      link.href = url;
      link.download = message.file?.name ?? message.kind;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not open the file'));
    } finally {
      setBusy(false);
    }
  };
  return <Button type="button" size="sm" variant="outline" className="max-w-full" loading={busy} onClick={() => void save()}><span className="truncate">Download {message.file?.name ?? message.kind}</span></Button>;
}

function Bubble({ chatId, message }: { chatId: string; message: ChatMessage }) {
  const ai = useAiOn();
  const note = message.direction === 'NOTE';
  const out = message.direction === 'OUT';
  return (
    <li className={cn('max-w-[85%] rounded-xl border px-3 py-2 text-sm', note ? 'self-center border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200' : out ? 'ml-auto border-border bg-accent' : 'self-start border-border bg-card')}>
      {note ? <p className="text-xs font-semibold">Note, only staff see it</p> : null}
      {message.file ? <FileLink chatId={chatId} message={message} /> : null}
      {message.body ? <p className="whitespace-pre-wrap wrap-anywhere">{message.body}</p> : null}
      {ai && message.body && !note ? <Translation chatId={chatId} messageId={message.id} text={message.body} /> : null}
      {!message.body && !message.file ? <p className="text-muted-foreground">A {message.kind} we cannot show</p> : null}
      <p className={cn('mt-1 text-right text-xs', message.status === 'FAILED' || message.status === 'UNKNOWN' ? 'text-destructive' : 'text-muted-foreground')}>
        {[message.byAi ? 'AI' : message.by, whenText(message.at), out ? TICKS[message.status] : null].filter(Boolean).join(' · ')}
      </p>
      {message.error ? <p className="text-xs text-destructive">{message.error}</p> : null}
    </li>
  );
}

function Composer({ chat }: { chat: Chat }) {
  const [text, setText] = useState('');
  const send = useSendText(chat.id);
  const sendFile = useSendFile(chat.id);
  const note = useAddNote(chat.id);
  const quick = useQuickReplies(chat.blocked === null);
  // One key for what is typed now: a second press sends nothing twice.
  const key = useRef<string>(crypto.randomUUID());
  const sent = (answer: { status: string; error: string | null }) => {
    if (answer.status === 'FAILED') toast.error(answer.error ?? 'WhatsApp did not accept the message');
    if (answer.status === 'UNKNOWN') toast.warning('WhatsApp did not answer. Look whether it arrived before you send it again.');
    key.current = crypto.randomUUID();
  };
  const failed = (error: unknown) => toast.error(getApiErrorMessage(error, 'Could not send'));
  const submit = () => {
    if (!text.trim() || send.isPending) return;
    send.mutate({ text: text.trim(), key: key.current }, { onSuccess: (answer) => { sent(answer); if (answer.status !== 'FAILED') setText(''); }, onError: failed });
  };
  const withArticles = useSetup().data?.document.features.articles === true;
  const [articles, setArticles] = useState(false);
  const website = chat.channel === 'WEBSITE';
  /** Put under what is written already. */
  const use = (words: string) => { setText((now) => (now.trim() ? `${now.trim()}\n\n${words}` : words).slice(0, 4096)); key.current = crypto.randomUUID(); };
  const free = chat.blocked === null;
  const left = free ? timeLeft(chat.windowEndsAt) : null;
  return (
    <div className="space-y-2 border-t border-border p-3">
      {chat.blocked ? <Notice warn>{website && chat.blocked === 'STOPPED' ? 'This visitor asked for no more messages. You can answer again when they write.' : BLOCKED[chat.blocked]}</Notice> : null}
      {chat.blocked === 'WINDOW_OVER' ? <SendApproved chat={chat} /> : null}
      {free && website ? <p className="text-xs text-muted-foreground">They read it on your website, where they wrote. If they have left, call them.</p> : null}
      {left ? <p className="text-xs text-muted-foreground">{left}</p> : null}
      <AiTools chat={chat} onReply={free ? (suggested) => { setText(suggested); key.current = crypto.randomUUID(); } : null} />
      {free && quick.data?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {quick.data.map((reply) => <Button key={reply.id} type="button" size="sm" variant="outline" onClick={() => setText(reply.body)}>{reply.title}</Button>)}
        </div>
      ) : null}
      {chat.blocked === 'HANDED_OVER' ? null : (
        <>
          <Textarea aria-label="Message" rows={2} maxLength={4096} value={text} placeholder={free ? (chat.channel === 'EMAIL' ? 'Write your answer by email' : 'Write a message') : 'Write a note for your colleagues'} onChange={(event) => { setText(event.target.value); key.current = crypto.randomUUID(); }}
            onKeyDown={(event) => { if (free && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit(); }} />
          <div className="flex flex-wrap items-center gap-2">
            {free && !website ? <FilePicker label="File to send" accept=".jpg,.jpeg,.png,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv" chosen={sendFile.isPending ? 'Sending…' : null} onFiles={([file]) => file && sendFile.mutate({ file, key: crypto.randomUUID() }, { onSuccess: sent, onError: failed })} /> : null}
            {free && withArticles ? <Button type="button" variant="ghost" size="sm" onClick={() => setArticles(true)}>Help articles</Button> : null}
            <Button type="button" variant="ghost" size="sm" disabled={!text.trim()} loading={note.isPending} onClick={() => note.mutate(text.trim(), { onSuccess: () => setText(''), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save the note')) })}>Save as note</Button>
            {free ? <Button type="button" size="sm" className="ml-auto" disabled={!text.trim()} loading={send.isPending} onClick={submit}>Send</Button> : null}
          </div>
          {articles ? <ArticlesDialog onClose={() => setArticles(false)} onUse={use} /> : null}
        </>
      )}
    </div>
  );
}

export function ChatThread({ chat }: { chat: Chat }) {
  const end = useRef<HTMLDivElement>(null);
  const newest = chat.messages[chat.messages.length - 1]?.id;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [newest]);
  return (
    <>
      <ul aria-label="Messages" className="flex max-h-96 flex-col gap-2 overflow-y-auto bg-muted/40 p-3">
        {chat.earlier && !chat.earlier.shared ? <li className="self-center text-xs text-muted-foreground">What was said before with another shop is not shown here.</li> : null}
        {chat.messages.length === 0 ? <li className="self-center text-sm text-muted-foreground">Nothing said yet in this part of the chat.</li> : null}
        {chat.messages.map((message) => <Bubble key={message.id} chatId={chat.id} message={message} />)}
        <li aria-hidden="true"><div ref={end} /></li>
      </ul>
      <Composer chat={chat} />
    </>
  );
}
