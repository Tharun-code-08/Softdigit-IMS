import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { boldSegments, replyBlocks } from '@/lib/assistant';
import { colors, spacing, typography } from '@/theme';

function Line({ text, style }: { text: string; style?: StyleProp<TextStyle> }) {
  return (
    <Text selectable style={[styles.body, style]}>
      {boldSegments(text).map((part, i) => (
        <Text key={i} style={part.bold ? styles.bold : undefined}>
          {part.text}
        </Text>
      ))}
    </Text>
  );
}

/** An answer: paragraphs, lists and bold, as selectable text (never markup). */
export function ReplyText({ text }: { text: string }) {
  return (
    <View style={styles.blocks}>
      {replyBlocks(text).map((block, i) =>
        block.kind === 'item' ? (
          <View key={i} style={styles.item}>
            <Text style={[styles.body, styles.marker]}>{block.marker}</Text>
            <Line text={block.text} style={styles.itemText} />
          </View>
        ) : (
          <Line key={i} text={block.text} />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  blocks: { gap: spacing.xs },
  item: { flexDirection: 'row', gap: spacing.sm, paddingLeft: spacing.xs },
  marker: { color: colors.muted, minWidth: 14 },
  itemText: { flex: 1 },
  body: { color: colors.text, fontSize: typography.size.base, lineHeight: typography.size.base * typography.lineHeight.normal },
  bold: { fontWeight: typography.weight.semibold },
});
