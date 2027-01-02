import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, IconButton } from '@/components/ui';
import { recordName, type AskedAbout } from '@/lib/ask-ai';
import { ASK_WORDS } from '@/lib/assistant-words';
import { colors, spacing, typography } from '@/theme';

/** Above the chat: the record the next question is about, and the way to ask about anything else. */
export function AboutChip({ about, onOff }: { about: AskedAbout; onOff: () => void }) {
  const name = recordName({ kind: about.kind, number: about.title });
  return (
    <View style={styles.about}>
      <Text style={styles.name} numberOfLines={2}>{ASK_WORDS.on(name)}</Text>
      <IconButton icon="close" variant="plain" accessibilityLabel={ASK_WORDS.off(name)} onPress={onOff} />
    </View>
  );
}

/** What can be asked with one tap. In one row, as the keyboard leaves little room. */
export function Suggestions({ texts, disabled, onAsk }: { texts: readonly string[]; disabled: boolean; onAsk: (text: string) => void }) {
  return (
    <View style={styles.row}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
        {texts.map((text) => <Button key={text} label={text} size="sm" variant="secondary" fullWidth={false} disabled={disabled} onPress={() => onAsk(text)} />)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  about: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingLeft: spacing.base, paddingRight: spacing.xs, backgroundColor: colors.primaryLight },
  name: { flex: 1, color: colors.primaryText, fontSize: typography.size.sm, fontWeight: typography.weight.semibold },
  row: { borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  // The row hears no tap outside of itself, and the buttons take one 2 above and below themselves.
  chips: { gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.xs },
});
