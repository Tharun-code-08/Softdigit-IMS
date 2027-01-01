import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Notice, Words } from '@/components/crm/bits';
import { FilterChips } from '@/components/FilterChips';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { Button, Input, Muted } from '@/components/ui';
import { useCrmAction, useQuickReplies, useTemplates } from '@/hooks/use-crm';
import { afterSend, BLOCKED, filled, isFilled, startingValues, timeLeft, usableTemplates } from '@/lib/crm/chat';
import type { Chat, MessageStatus } from '@/lib/crm/types';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';
import { spacing } from '@/theme';

type Sent = { status: MessageStatus; error: string | null };

/**
 * One key for what is sent: pressed again after a lost answer, it is one message. Once the server has answered, the next press
 * is a new message, also after a failed one, as the old key would only give the failure back.
 */
function useMessageSender(chatId: string) {
  const action = useCrmAction();
  const key = useRef<RequestKey | null>(null);
  const send = async (path: 'messages' | 'template', body: Record<string, unknown>, onGone: () => void) => {
    key.current = requestKeyFor(key.current, [path, body], newSaveKey);
    await action.run<Sent>({ path: `/crm/inbox/${chatId}/${path}`, body: { ...body, key: key.current.key } }, {
      onDone: (answer) => {
        key.current = null;
        const { clear, problem } = afterSend(answer);
        if (clear) onGone();
        if (problem) showToast(problem, answer.status === 'FAILED' ? 'error' : 'info', 5000);
      },
    });
  };
  return { send, busy: action.busy, problem: action.problem, clearProblem: () => action.setProblem(null) };
}

/** Where an answer is written, or why none can go now and what can go in its place. */
export function ChatComposer({ chat, mayWrite }: { chat: Chat; mayWrite: boolean }) {
  const free = chat.blocked === null;
  const left = free ? timeLeft(chat.windowEndsAt) : null;
  return (
    <View style={styles.box}>
      {chat.blocked ? <Notice text={chat.channel !== 'WHATSAPP' && chat.blocked === 'STOPPED' ? 'This person asked for no more messages.' : BLOCKED[chat.blocked]} /> : null}
      {left ? <Muted>{left}</Muted> : null}
      {!mayWrite ? null : free ? <FreeText chat={chat} /> : chat.blocked === 'WINDOW_OVER' ? <Approved chat={chat} /> : null}
    </View>
  );
}

function FreeText({ chat }: { chat: Chat }) {
  const [text, setText] = useState('');
  const sender = useMessageSender(chat.id);
  const quick = useQuickReplies(true).data ?? [];
  const write = (next: string) => {
    setText(next);
    sender.clearProblem();
  };
  return (
    <>
      {quick.length > 0 ? <FilterChips options={quick.map((one) => ({ value: one.id, label: one.title }))} value="-" onChange={(id) => write(quick.find((one) => one.id === id)?.body ?? text)} /> : null}
      <Input accessibilityLabel="Message" placeholder={chat.channel === 'EMAIL' ? 'Write your answer by email' : 'Write a message'} value={text} onChangeText={write} maxLength={4096} multiline editable={!sender.busy} style={styles.input} error={sender.problem} />
      <Button label="Send" icon="send" size="sm" disabled={!text.trim()} loading={sender.busy} onPress={() => void sender.send('messages', { text: text.trim() }, () => setText(''))} />
    </>
  );
}

/** After the 24 hours: choose a message WhatsApp approved, fill its blanks, send. */
function Approved({ chat }: { chat: Chat }) {
  const templates = useTemplates(true);
  const sender = useMessageSender(chat.id);
  const [chosen, setChosen] = useState('');
  const [values, setValues] = useState<string[]>([]);
  const usable = usableTemplates(templates.data ?? [], chat);
  const template = usable.find((one) => one.id === chosen);
  const pick = (id: string) => {
    const next = usable.find((one) => one.id === id);
    setChosen(id);
    setValues(next ? startingValues(next, chat) : []);
    sender.clearProblem();
  };
  if (templates.isError && !templates.data) return <Button label="Could not load the approved messages. Try again" variant="secondary" size="sm" onPress={() => void templates.refetch()} />;
  if (!templates.data) return <Muted>Loading the approved messages…</Muted>;
  if (usable.length === 0) return <Muted>There is no approved message yet. They are written on the website.</Muted>;
  return (
    <>
      <SelectField label="Approved message" value={chosen} onChange={pick} placeholder="Choose a message" options={usable.map((one) => ({ value: one.id, label: one.title }))} />
      {template ? (
        <>
          {template.variables.map((label, at) => <Input key={`${template.id} ${at}`} label={label} value={values[at] ?? ''} onChangeText={(value) => setValues((now) => now.map((was, i) => (i === at ? value : was)))} maxLength={200} />)}
          <Words>{filled(template, values)}</Words>
          {sender.problem ? <Words tone="late">{sender.problem}</Words> : null}
          <Button label="Send this message" icon="send" size="sm" disabled={!isFilled(template, values)} loading={sender.busy} onPress={() => void sender.send('template', { templateId: template.id, values: values.map((value) => value.trim()) }, () => pick(''))} />
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing.xs },
  input: { maxHeight: 120 },
});
