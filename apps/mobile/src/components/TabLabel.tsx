import { StyleSheet, Text, type ColorValue } from 'react-native';
import { iconColor } from '@/lib/icon-color';
import { typography } from '@/theme';

type Props = { color: ColorValue; position: 'below-icon' | 'beside-icon'; children: string };

/**
 * The name below an icon of the tab bar, as `tabBarLabel` of each bar. The bar has one height, so large text stops a little
 * above the usual size: the label of the navigator itself knows only "as large as the phone says" and "never larger".
 */
export const tabLabel = ({ color, position, children }: Props) => (
  <Text style={[styles.label, { color: iconColor(color) }, position === 'beside-icon' && styles.beside]} numberOfLines={1} maxFontSizeMultiplier={typography.most.tab}>
    {children}
  </Text>
);

const styles = StyleSheet.create({
  label: { fontSize: typography.size.xs, fontWeight: '600', textAlign: 'center' },
  // On a wide screen.
  beside: { marginLeft: 8 },
});
