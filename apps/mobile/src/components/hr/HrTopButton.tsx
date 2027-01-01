import type { Ionicons } from '@expo/vector-icons';
import { useWindowDimensions } from 'react-native';
import { Button, IconButton } from '@/components/ui';

/** With larger text than this the words have no room in the bar on top of a small phone. */
const LARGE_TEXT = 1.3;

/** What one does on a page, in the bar on top (`headerRight`): the words, or only the icon with large text. */
export function HrTopButton({ label, icon, onPress }: { label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void }) {
  const isLarge = useWindowDimensions().fontScale > LARGE_TEXT;
  if (isLarge) return <IconButton icon={icon} accessibilityLabel={label} onPress={onPress} />;
  return <Button label={label} icon={icon} variant="secondary" size="sm" fullWidth={false} onPress={onPress} />;
}
