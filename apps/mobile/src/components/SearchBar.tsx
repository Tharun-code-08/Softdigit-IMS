import { useState, useCallback, useEffect, useRef } from 'react';
import { View, TextInput, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing, typography } from '@/theme';
import { useDebounce } from '@/hooks/use-debounce';
import { SEARCH } from '@/lib/constants';

export function SearchBar({
  placeholder = 'Search…',
  onSearch,
  debounceMs = SEARCH.DEBOUNCE_MS,
  style,
}: {
  placeholder?: string;
  onSearch: (term: string) => void;
  debounceMs?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const [text, setText] = useState('');
  const debouncedText = useDebounce(text, debounceMs);

  // Report every change of the debounced term, including back to '' when the
  // user deletes the text (a plain object here was recreated each render).
  const lastReported = useRef('');
  useEffect(() => {
    if (debouncedText === lastReported.current) return;
    lastReported.current = debouncedText;
    onSearch(debouncedText);
  }, [debouncedText, onSearch]);

  const clear = useCallback(() => {
    setText('');
    lastReported.current = '';
    onSearch('');
  }, [onSearch]);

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
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      {text.length > 0 ? (
        <Pressable onPress={clear} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear search">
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
    borderColor: colors.border,
    borderRadius: 8,
    minHeight: 44,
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
