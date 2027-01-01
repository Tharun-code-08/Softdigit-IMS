import { StyleSheet, Text } from 'react-native';
import { Button, Card, Muted } from '@/components/ui';
import { colors, typography } from '@/theme';

/** Who a document is for, or the bill it is about, once that is known. `onChange` left out: it cannot be changed now. */
export function PickedParty({ name, detail, changeLabel = 'Change', onChange }: { name: string; detail?: string | null; changeLabel?: string; onChange?: () => void }) {
  return (
    <Card>
      <Text style={styles.name}>{name}</Text>
      {detail ? <Muted>{detail}</Muted> : null}
      {onChange ? <Button label={changeLabel} variant="secondary" size="sm" onPress={onChange} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({ name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text } });
