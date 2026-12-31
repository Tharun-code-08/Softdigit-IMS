import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ReplyText } from './ReplyText';
import { canRate, phoneText, plainText, replyLabel, type ChatMessage } from '@/lib/assistant';
import { colors, radius, spacing, typography } from '@/theme';

/** A small text button under an answer, or beside a question that needs another go. */
export function Action({ label, onPress, selected, accessibilityLabel }: { label: string; onPress: () => void; selected?: boolean; accessibilityLabel?: string }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={selected === undefined ? undefined : { selected }}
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

/** One saved message: the question, the answer with its actions, or what became of a draft. */
export function MessageRow({ message, onRate, onReport }: { message: ChatMessage; onRate: (value: 'up' | 'down') => void; onReport: () => void }) {
  if (message.role === 'user') return <UserBubble text={message.text} attachment={message.kind === 'attachment'} />;
  if (message.kind === 'decision') {
    return (
      <View style={[styles.answer, styles.decision]}>
        <Ionicons name="checkmark-done" size={16} color={colors.primaryText} />
        <View style={styles.flex}>
          <ReplyText text={message.text} />
        </View>
      </View>
    );
  }
  const label = replyLabel(message);
  const rateable = canRate(message);
  const value = message.feedback?.value;
  const text = phoneText(message.text);
  return (
    <View style={styles.answer}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <ReplyText text={text} />
      <View style={styles.actions}>
        {rateable ? (
          <>
            <Text style={styles.ask}>Helpful?</Text>
            <Action label="Yes" selected={value === 'up'} accessibilityLabel="Yes, helpful" onPress={() => onRate('up')} />
            <Action label="No" selected={value === 'down'} accessibilityLabel="No, not helpful" onPress={() => onRate('down')} />
          </>
        ) : null}
        {/* The share sheet also offers Copy. */}
        <Action label="Share" accessibilityLabel="Share this answer" onPress={() => void Share.share({ message: plainText(text) }).catch(() => undefined)} />
        {rateable ? <Action label={message.feedback?.reason ? 'Reported' : 'Report'} accessibilityLabel="Report this answer" onPress={onReport} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowUser: { flexDirection: 'row', justifyContent: 'flex-end' },
  bubble: { maxWidth: '86%', borderRadius: radius.xl, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: colors.primary },
  faded: { opacity: 0.7 },
  userText: { color: colors.onPrimary, fontSize: typography.size.base, lineHeight: typography.size.base * typography.lineHeight.normal },
  answer: { borderRadius: radius.xl, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, gap: spacing.xs },
  decision: { flexDirection: 'row', gap: spacing.sm, backgroundColor: colors.cardAlt },
  label: { color: colors.muted, fontSize: typography.size.xs, fontWeight: typography.weight.semibold, textTransform: 'uppercase', letterSpacing: 0.5 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  ask: { color: colors.muted, fontSize: typography.size.xs },
  action: { minHeight: 32, justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: 'transparent' },
  actionOn: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  actionText: { color: colors.muted, fontSize: typography.size.xs, fontWeight: typography.weight.semibold },
  actionTextOn: { color: colors.primaryText },
  pressed: { backgroundColor: colors.pressed },
});
