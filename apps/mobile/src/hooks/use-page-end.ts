import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '@/theme';

/** The `paddingBottom` of a page that scrolls and has nothing at its foot: its last line stays clear of the navigation bar of the phone. */
export const usePageEnd = (): number => useSafeAreaInsets().bottom + spacing.xl;
