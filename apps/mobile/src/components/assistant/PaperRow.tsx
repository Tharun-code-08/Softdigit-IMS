import { useMemo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { confirmAction } from '@/components/ConfirmSheet';
import { Buttons, Section, Words } from '@/components/kit/Parts';
import { SheetText } from '@/components/kit/Sheet';
import { Button, Muted } from '@/components/ui';
import { ReadingPaper, Working } from './TurnStatus';
import type { WaitingDraft } from '@/lib/assistant';
import { PAPER_WORDS, PHOTO_WORDS } from '@/lib/assistant-words';
import { sentText } from '@/lib/chat-photos';
import { stampText } from '@/lib/kit/clock';
import type { Paper, PaperStand } from '@/lib/paper-box';
import { pagesOf } from '@/lib/paper-files';
import type { SendingPaper } from '@/store/assistantStore';
import { colors, radius, spacing } from '@/theme';

type Props = {
  paper: Paper;
  /** How it stands (`standOf` in lib/paper-box). */
  stand: PaperStand;
  /** Set while its pages go out. */
  sending: SendingPaper | null;
  /** The server answers as soon as the pages are there, and reads them then. */
  readsLater: boolean;
  /** The draft that waits for the person. */
  draft: WaitingDraft | null;
  online: boolean;
  /** `over`: it may take the place of this draft. */
  onSend: (over?: string) => void;
  onOpenChat: (chatId: string) => void;
  onDelete: () => void;
};

/** Why a paper waits, or what became of it. */
const SAID: Record<Exclude<PaperStand, 'sending' | 'refused' | 'draft' | 'waiting'>, string> = {
  reading: PAPER_WORDS.reading,
  failed: PAPER_WORDS.notRead,
  old: PAPER_WORDS.old,
  next: PAPER_WORDS.next,
  off: PAPER_WORDS.off,
  ended: PAPER_WORDS.ended,
  allowance: PAPER_WORDS.allowance,
};

/** A paper that is not in the open chat, at the end of it: its pages, why it waits or where it is, and what can be done. */
export function PaperRow({ paper, stand, sending, readsLater, draft, online, onSend, onOpenChat, onDelete }: Props) {
  const photos = useMemo(() => pagesOf(paper), [paper]);
  const title = PAPER_WORDS.title(photos.length);

  async function askToDelete() {
    const message = paper.unanswered ? PAPER_WORDS.deleteMaybeThere : PAPER_WORDS.deleteMessage;
    if (await confirmAction({ title: PAPER_WORDS.deleteTitle, message, confirmLabel: PAPER_WORDS.delete, tone: 'danger', icon: 'trash-outline' })) onDelete();
  }

  return (
    <Section>
      <Words tone="strong">{title}</Words>
      <Words tone="muted">{stampText(new Date(paper.takenAt).toISOString())}</Words>
      {paper.note ? <Words>{paper.note}</Words> : null}
      <View style={styles.thumbs}>
        {photos.map(({ uri }, index) => <Image key={uri} source={{ uri }} style={styles.thumb} accessibilityLabel={PHOTO_WORDS.page(index + 1)} />)}
      </View>
      {stand === 'sending' && sending ? <OnItsWay sending={sending} readsLater={readsLater} online={online} /> : null}
      {stand === 'refused' ? <SheetText tone="problem">{paper.problem ?? PAPER_WORDS.noAnswer}</SheetText> : null}
      {stand === 'draft' && draft ? <Words>{PAPER_WORDS.draft(draft.taskNumber)}</Words> : null}
      {stand === 'waiting' ? <Words>{online ? PAPER_WORDS.goesNow : PAPER_WORDS.waiting}</Words> : null}
      {stand === 'sending' || stand === 'refused' || stand === 'draft' || stand === 'waiting' ? null : <Words>{SAID[stand]}</Words>}
      {stand === 'sending' ? null : (
        <Buttons>
          {stand === 'waiting' && online ? <Button label={PAPER_WORDS.sendNow} size="sm" fullWidth={false} onPress={() => onSend()} /> : null}
          {stand === 'old' ? <Button label={PAPER_WORDS.send} size="sm" fullWidth={false} disabled={!online} onPress={() => onSend()} /> : null}
          {stand === 'refused' ? <Button label={PAPER_WORDS.sendAgain} variant="secondary" size="sm" fullWidth={false} disabled={!online} onPress={() => onSend()} /> : null}
          {stand === 'draft' && draft ? <Button label={PAPER_WORDS.readAnyway} variant="secondary" size="sm" fullWidth={false} disabled={!online} onPress={() => onSend(draft.id)} /> : null}
          {stand === 'draft' && draft?.chatId ? <OpenChat label={PAPER_WORDS.openDraft} chatId={draft.chatId} onOpen={onOpenChat} /> : null}
          {(stand === 'reading' || stand === 'failed') && paper.chatId ? <OpenChat label={PAPER_WORDS.openChat} chatId={paper.chatId} onOpen={onOpenChat} /> : null}
          {stand === 'reading' ? null : <Button label={PAPER_WORDS.delete} accessibilityLabel={`${PAPER_WORDS.delete}: ${title}`} variant="ghost" size="sm" fullWidth={false} onPress={() => void askToDelete()} />}
        </Buttons>
      )}
    </Section>
  );
}

const OpenChat = ({ label, chatId, onOpen }: { label: string; chatId: string; onOpen: (chatId: string) => void }) => <Button label={label} variant="secondary" size="sm" fullWidth={false} onPress={() => onOpen(chatId)} />;

/** An older server reads the paper before it answers: once all pages are there, this shows how far it is. */
function OnItsWay({ sending, readsLater, online }: { sending: SendingPaper; readsLater: boolean; online: boolean }) {
  const { key, sent, total, startedAt } = sending;
  const isSent = total > 0 && sent >= total;
  if (isSent && !readsLater) return <ReadingPaper clientKey={key} since={startedAt} online={online} />;
  return <Working since={startedAt} online={online} doing={PAPER_WORDS.sending(sentText(sending))} hint={<Muted>{PAPER_WORDS.keepOpen}</Muted>} />;
}

const styles = StyleSheet.create({
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  thumb: { width: 56, height: 56, borderRadius: radius.md, backgroundColor: colors.cardAlt },
});
