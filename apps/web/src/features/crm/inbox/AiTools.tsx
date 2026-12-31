import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { Notice } from '../components/bits';
import { useSetup } from '../hooks';
import type { Chat } from '../types';
import { useAssist, useChatAi } from './hooks';

const failed = (error: unknown) => toast.error(getApiErrorMessage(error, 'Could not do that'));

export const useAiOn = () => useSetup().data?.document.features.aiChat === true;

/** Who answers this chat, and the AI's help beside it. A suggested reply only lands in the box: staff send it. */
export function AiTools({ chat, onReply }: { chat: Chat; onReply: ((text: string) => void) | null }) {
  const on = useAiOn();
  const answer = useChatAi(chat.id);
  const assist = useAssist(chat.id);
  const [summary, setSummary] = useState('');
  if (!on) return null;
  const answering = chat.ai?.state === 'ON';
  const open = chat.lead && chat.lead.statusKind !== 'CLOSED' && chat.lead.statusKind !== 'CONVERTED';
  const whatsapp = chat.channel === 'WHATSAPP' && chat.blocked !== 'HANDED_OVER';
  return (
    <div className="space-y-2">
      {answering ? <p className="text-sm font-medium">The AI is answering this chat.</p> : null}
      {chat.ai?.state === 'HANDED' && chat.ai.note ? <Notice><span className="whitespace-pre-wrap">{chat.ai.note}</span></Notice> : null}
      <div className="flex flex-wrap gap-1.5">
        {whatsapp && (answering || open) ? <Button type="button" size="sm" variant="outline" loading={answer.isPending} onClick={() => answer.mutate(!answering, { onError: failed })}>{answering ? 'Take over' : 'Let the AI answer'}</Button> : null}
        <Button type="button" size="sm" variant="ghost" loading={assist.isPending && assist.variables?.kind === 'summary'} onClick={() => assist.mutate({ kind: 'summary' }, { onSuccess: ({ text }) => setSummary(text), onError: failed })}>Summary</Button>
        {onReply ? <Button type="button" size="sm" variant="ghost" loading={assist.isPending && assist.variables?.kind === 'reply'} onClick={() => assist.mutate({ kind: 'reply' }, { onSuccess: ({ text }) => onReply(text), onError: failed })}>Suggest a reply</Button> : null}
      </div>
      {summary ? <p className="whitespace-pre-wrap text-sm">{summary}</p> : null}
    </div>
  );
}

/** A message in the other of the two languages, under it. */
export function Translation({ chatId, messageId, text }: { chatId: string; messageId: string; text: string }) {
  const assist = useAssist(chatId);
  const to = /[\u0B80-\u0BFF]/.test(text) ? 'en' : 'ta';
  if (assist.data) return <p className="mt-1 whitespace-pre-wrap border-t border-border pt-1">{assist.data.text}</p>;
  return <Button type="button" size="sm" variant="ghost" className="mt-1" loading={assist.isPending} onClick={() => assist.mutate({ kind: 'translate', messageId, to }, { onError: failed })}>Translate</Button>;
}
