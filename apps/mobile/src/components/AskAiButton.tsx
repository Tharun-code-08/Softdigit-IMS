import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useGlobalSearchParams, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRoundAskAi } from '@/hooks/use-ask-ai';
import { useIsTyping } from '@/hooks/use-is-typing';
import { ASK_WORDS } from '@/lib/assistant-words';
import { ROUND, roundBottom } from '@/lib/bottom-room';
import { openAskAi } from '@/lib/open-ask-ai';
import { useRoundButtonStore } from '@/store/roundButtonStore';
import { colors, shadows } from '@/theme';

/** The one round button of Ask AI, over the tabs and the lists (`askAiPlace` in lib/ask-ai). The page of a record has it in the bar on top. */
export function AskAiButton() {
  const { isShown: isOnPage, hasNews, isOverTabs } = useRoundAskAi();
  const page = usePathname();
  // The one part of an address that says which list it is.
  const { side } = useGlobalSearchParams<{ side?: string }>();
  const isTyping = useIsTyping(page);
  const insets = useSafeAreaInsets();
  const isShown = isOnPage && !isTyping;
  // The messages make room for it.
  useEffect(() => {
    useRoundButtonStore.setState({ isShown, isOverTabs });
    return () => useRoundButtonStore.setState({ isShown: false });
  }, [isShown, isOverTabs]);
  if (!isShown) return null;
  return (
    <Pressable
      onPress={() => openAskAi({ from: side === 'supplier' ? `${page}?side=supplier` : page })}
      style={({ pressed }) => [styles.button, { bottom: insets.bottom + roundBottom(isOverTabs) }, pressed && styles.pressed]}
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
