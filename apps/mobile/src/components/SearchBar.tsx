import { useState, useCallback, useEffect, useRef } from 'react';
import { View, TextInput, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing, typography } from '@/theme';
import { useDebounce } from '@/hooks/use-debounce';
import { SEARCH } from '@/lib/constants';

export function SearchBar({
  placeholder = 'Search…',
  initial = '',
  onSearch,
  onSubmit,
  debounceMs = SEARCH.DEBOUNCE_MS,
  autoFocus = false,
  style,
}: {
  placeholder?: string;
  /** What is searched for already, such as by a link. When it changes from outside, it takes the place of what is typed. */
  initial?: string;
  onSearch?: (term: string) => void;
  /** Once the search key of the keyboard is pressed: for a search whose results stand on another page. */
  onSubmit?: (term: string) => void;
  debounceMs?: number;
  /** For a page that is there to search: the keyboard opens with it. */
  autoFocus?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [text, setText] = useState(initial);
  const debouncedText = useDebounce(text, debounceMs);

  // Report every change of the debounced term, including back to '' when the
  // user deletes the text (a plain object here was recreated each render).
  const lastReported = useRef(initial);
  // Only a new term reports: with another function alone, the old term would be reported once more.
  const report = useRef(onSearch);
  report.current = onSearch;
  useEffect(() => {
    if (debouncedText === lastReported.current) return;
    lastReported.current = debouncedText;
    report.current?.(debouncedText);
  }, [debouncedText]);
  useEffect(() => {
    // The page may have left out the spaces around what was typed.
    if (initial === lastReported.current.trim()) return;
    lastReported.current = initial;
    setText(initial);
  }, [initial]);

  const clear = useCallback(() => {
    setText('');
    lastReported.current = '';
    report.current?.('');
  }, []);

  return (
    <View style={[styles.container, style]}>
      {/* Decorative: hidden from screen readers, which otherwise stop on it first. */}
      <Ionicons
        name="search-outline"
        size={18}
        color={colors.muted}
        style={styles.icon}
        accessible={false}
        importantForAccessibility="no"
      />
      <TextInput
        style={styles.input}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        value={text}
        onChangeText={setText}
        // The hint goes away with the first letter, and the name stays.
        accessibilityLabel={placeholder.replace(/…$/, '')}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        onSubmitEditing={() => onSubmit?.(text.trim())}
      />
      {text.length > 0 ? (
        <Pressable onPress={clear} hitSlop={15} accessibilityRole="button" accessibilityLabel="Clear search">
          <Ionicons name="close-circle" size={18} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: radius.md,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  icon: { marginRight: spacing.sm },
  input: {
    flex: 1,
    paddingVertical: 10,
    fontSize: typography.size.md,
    color: colors.text,
  },
});
