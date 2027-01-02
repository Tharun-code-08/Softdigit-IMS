import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DraftDone } from './DraftDone';
import { PageThumbs } from './ReadingPhotos';
import { RecordChips } from './RecordChips';
import { ReplyText } from './ReplyText';
import { canRate, phoneText, plainText, replyLabel, type ChatMessage } from '@/lib/assistant';
import { PHOTO_WORDS } from '@/lib/assistant-words';
import { readingPages, whatsAppText, type ReadingPage } from '@/lib/chat-photos';
import { colors, radius, spacing, typography } from '@/theme';

/** So far above and below it a tap still counts, which makes 48 of its 32. */
const BESIDE = 8;

/** A small text button under an answer, or beside a question that needs another go. */
export function Action({ label, onPress, selected, disabled, accessibilityLabel }: { label: string; onPress: () => void; selected?: boolean; disabled?: boolean; accessibilityLabel?: string }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={{ top: BESIDE, bottom: BESIDE, left: 2, right: 2 }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={selected === undefined && disabled === undefined ? undefined : { selected, disabled }}
      style={({ pressed }) => [styles.action, selected && styles.actionOn, pressed && styles.pressed]}
    >
      <Text style={[styles.actionText, selected && styles.actionTextOn]}>{label}</Text>
    </Pressable>
  );
}

export function UserBubble({ text, attachment, faded }: { text: string; attachment?: boolean; faded?: boolean }) {
  return (
    <View style={styles.rowUser}>
      <View style={[styles.bubble, faded && styles.faded]}>
        <Text selectable style={styles.userText}>
          {attachment ? <Ionicons name="attach" size={14} color={colors.onPrimary} accessibilityLabel="File" /> : null}
          {text}
        </Text>
      </View>
    </View>
  );
}

type Props = {
  message: ChatMessage;
  onRate: (value: 'up' | 'down') => void;
  onReport: () => void;
  onOpenPhotos: (pages: ReadingPage[], at: number) => void;
  /** A WhatsApp chat: its answers are not rated from here (the server does not take it). */
  readOnly?: boolean;
};

/** One saved message: the question, the answer with its actions, or what became of a draft. */
export function MessageRow({ message, onRate, onReport, onOpenPhotos, readOnly }: Props) {
  const pages = message.photos ? readingPages(message.photos) : [];
  const thumbs = pages.length ? <PageThumbs pages={pages} onOpen={(at) => onOpenPhotos(pages, at)} /> : null;
  if (message.role === 'user') {
    const note = message.attachment ? PHOTO_WORDS.fromWhatsApp[message.attachment] : message.fromWeb ? PHOTO_WORDS.fromWeb : null;
    return (
      <View style={styles.turn}>
        <UserBubble text={message.attachment ? whatsAppText(message.text) : message.text} attachment={message.kind === 'attachment' || !!message.attachment} />
        {note ? <Text style={styles.under}>{note}</Text> : null}
        {thumbs ? <View style={styles.thumbsEnd}>{thumbs}</View> : null}
      </View>
    );
  }
  if (message.kind === 'decision') {
    return (
      <View style={[styles.answer, styles.decision]}>
        <Ionicons name="checkmark-done" size={16} color={colors.primaryText} />
        <View style={styles.flex}>
          <ReplyText text={message.text} />
          {message.record ? <DraftDone record={message.record} /> : null}
        </View>
      </View>
    );
  }
  const label = replyLabel(message);
  const rateable = !readOnly && canRate(message);
  const value = message.feedback?.value;
  const text = phoneText(message.text);
  return (
    <View style={styles.answer}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <ReplyText text={text} />
      {message.records?.length ? <RecordChips records={message.records} /> : null}
      {thumbs}
      {message.delivery === 'failed' ? <Text style={styles.failed}>{PHOTO_WORDS.notDelivered}</Text> : null}
      <View style={styles.actions}>
        {rateable ? (
          <>
            <Text style={styles.ask}>Helpful?</Text>
            <Action label="Yes" selected={value === 'up'} accessibilityLabel="Yes, helpful" onPress={() => onRate('up')} />
            <Action label="No" selected={value === 'down'} accessibilityLabel="No, not helpful" onPress={() => onRate('down')} />
          </>
        ) : null}
        {/* The share sheet also offers Copy. A question that was stopped can have no answer. */}
        {text.trim() ? <Action label="Share" accessibilityLabel="Share this answer" onPress={() => void Share.share({ message: plainText(text) }).catch(() => undefined)} /> : null}
        {rateable ? <Action label={message.feedback?.reason ? 'Reported' : 'Report'} accessibilityLabel="Report this answer" onPress={onReport} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  turn: { gap: spacing.xs },
  under: { color: colors.muted, fontSize: typography.size.xs, textAlign: 'right' },
  thumbsEnd: { alignItems: 'flex-end' },
  failed: { color: colors.danger, fontSize: typography.size.xs },
  rowUser: { flexDirection: 'row', justifyContent: 'flex-end' },
  bubble: { maxWidth: '86%', borderRadius: radius.xl, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: colors.primary },
  faded: { opacity: 0.7 },
  userText: { color: colors.onPrimary, fontSize: typography.size.base, lineHeight: typography.size.base * typography.lineHeight.normal },
  answer: { borderRadius: radius.xl, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, gap: spacing.xs },
  decision: { flexDirection: 'row', gap: spacing.sm, backgroundColor: colors.cardAlt },
  label: { color: colors.muted, fontSize: typography.size.xs, fontWeight: typography.weight.semibold, textTransform: 'uppercase', letterSpacing: 0.5 },
  // With large text they stand in two lines, which are so far apart that a tap never counts for the wrong one.
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.xs, rowGap: 2 * BESIDE },
  ask: { color: colors.muted, fontSize: typography.size.xs },
  action: { minHeight: 32, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: 'transparent' },
  actionOn: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  actionText: { color: colors.muted, fontSize: typography.size.xs, fontWeight: typography.weight.semibold },
  actionTextOn: { color: colors.primaryText },
  pressed: { backgroundColor: colors.pressed },
});
