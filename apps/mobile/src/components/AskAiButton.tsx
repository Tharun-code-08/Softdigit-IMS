import { useEffect, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useGlobalSearchParams, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ROUND, useRoundAskAi } from '@/hooks/use-ask-ai';
import { ASK_WORDS } from '@/lib/assistant-words';
import { openAskAi } from '@/lib/open-ask-ai';
import { colors, shadows } from '@/theme';

/** The bar of the tabs, without the room for the phone's own bar below it. */
const TAB_BAR = 49;

/** Whether somebody types. `page`: another one is looked at anew, as the keyboard of a window can go without a word. */
function useIsTyping(page: string): boolean {
  const [isTyping, setTyping] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  useEffect(() => setTyping(Keyboard.isVisible()), [page]);
  return isTyping;
}

/** The one round button of Ask AI, over the tabs and the lists (`askAiPlace` in lib/ask-ai). The page of a record has it in the bar on top. */
export function AskAiButton() {
  const { isShown, hasNews, isOverTabs } = useRoundAskAi();
  const page = usePathname();
  // The one part of an address that says which list it is.
  const { side } = useGlobalSearchParams<{ side?: string }>();
  const isTyping = useIsTyping(page);
  const insets = useSafeAreaInsets();
  if (!isShown || isTyping) return null;
  return (
    <Pressable
      onPress={() => openAskAi({ from: side === 'supplier' ? `${page}?side=supplier` : page })}
      style={({ pressed }) => [styles.button, { bottom: insets.bottom + (isOverTabs ? TAB_BAR : 0) + ROUND.gap }, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={hasNews ? `${ASK_WORDS.label}, ${ASK_WORDS.hasNews}` : ASK_WORDS.label}
    >
      <Ionicons name="sparkles" size={24} color={colors.onPrimary} />
      {hasNews ? <AskAiDot /> : null}
    </Pressable>
  );
}

/** An answer came that was not seen yet. */
export function AskAiDot() {
  return <View pointerEvents="none" style={styles.dot} />;
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    right: ROUND.gap,
    width: ROUND.size,
    height: ROUND.size,
    borderRadius: ROUND.size / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    // Below the messages that lie over every page.
    ...shadows.md,
  },
  pressed: { backgroundColor: colors.primaryDark },
  dot: { position: 'absolute', top: 2, right: 2, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: colors.card, backgroundColor: colors.dangerSolid },
});
