import { Children, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { spacing } from '@/theme';

/** A field keeps this much room, times the size of the text. */
const FIELD_WIDTH = 130;

/** Fields beside each other, as far as the screen has room for them: with large text they stand below each other. */
export function Beside({ children }: { children: ReactNode }) {
  const basis = { flexBasis: FIELD_WIDTH * useWindowDimensions().fontScale };
  return <View style={styles.row}>{Children.toArray(children).map((child, index) => <View key={index} style={[styles.field, basis]}>{child}</View>)}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm },
  field: { flexGrow: 1, flexShrink: 1 },
});
