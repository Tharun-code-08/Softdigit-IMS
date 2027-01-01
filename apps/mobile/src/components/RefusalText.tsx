import { StyleSheet, Text, View } from 'react-native';
import { otherFields, type Refusal } from '@/lib/errors';
import { colors } from '@/theme';

/**
 * The server's refusal, with the message for each field it named that the form does not already mark
 * (`shown`), so that the person can tell what to put right.
 */
export function RefusalText({ refusal, shown = [] }: { refusal: Refusal | null; shown?: readonly string[] }) {
  if (!refusal) return null;
  const named = [...new Set(otherFields(refusal.fields, shown))].filter((message) => !refusal.message.includes(message)).slice(0, 4);
  return (
    <View accessibilityRole="alert">
      <Text style={styles.wrong}>{refusal.message}</Text>
      {named.map((message) => (
        <Text key={message} style={styles.wrong}>{`• ${message}`}</Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({ wrong: { color: colors.danger } });
