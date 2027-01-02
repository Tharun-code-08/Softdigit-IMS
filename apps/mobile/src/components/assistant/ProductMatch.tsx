import { useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { Button, IconButton, Input, Muted } from '@/components/ui';
import { useDebounce } from '@/hooks/use-debounce';
import { useProducts } from '@/hooks/use-products';
import { getApiErrorMessage } from '@/lib/api-error';
import { REVIEW_WORDS } from '@/lib/assistant-words';
import type { DraftChoice, DraftLine } from '@/lib/list-draft';
import { colors, spacing, typography } from '@/theme';

/** A full-screen sheet with a title and a close button, for the pickers of the line check. */
export function PickerSheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <AppModal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={[styles.sheet, { paddingTop: insets.top, paddingBottom: insets.bottom }]} behavior="padding">
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          <IconButton icon="close" accessibilityLabel={REVIEW_WORDS.close} onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {visible ? children : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

function Choice({ choice, onPick }: { choice: DraftChoice; onPick: (choice: DraftChoice) => void }) {
  return (
    <Pressable style={styles.row} onPress={() => onPick(choice)} accessibilityRole="button" accessibilityLabel={choice.label}>
      <Text style={styles.name}>{choice.label}</Text>
    </Pressable>
  );
}

/** The close names the server found, then a search of the products. */
export function ProductMatch({ line, onPick }: { line: DraftLine; onPick: (choice: DraftChoice) => void }) {
  const [search, setSearch] = useState('');
  const term = useDebounce(search, 350).trim();
  const query = useProducts({ search: term || undefined, isActive: true, limit: 20 });
  // A product that only groups sizes or colours is not stocked itself.
  const found = term ? (query.data?.items ?? []).filter((p) => !p.isTemplate) : [];

  return (
    <View>
      <Input placeholder={REVIEW_WORDS.searchProducts} accessibilityLabel={REVIEW_WORDS.searchProducts} value={search} onChangeText={setSearch} autoCorrect={false} />
      {!term && line.suggestions.length ? (
        <>
          <Muted>{REVIEW_WORDS.suggestions}</Muted>
          {line.suggestions.map((choice) => (
            <Choice key={choice.id} choice={choice} onPick={onPick} />
          ))}
        </>
      ) : null}
      {found.map((product) => (
        <Pressable
          key={product.id}
          style={styles.row}
          onPress={() => onPick({ id: product.id, label: product.description })}
          accessibilityRole="button"
          accessibilityLabel={product.description}
        >
          <Text style={styles.name}>{product.description}</Text>
          <Muted>{product.productCode}</Muted>
        </Pressable>
      ))}
      {/* A search that failed is not "none found": that would invite adding the product a second time. */}
      {term && query.isError && !query.data ? (
        <>
          <Muted>{getApiErrorMessage(query.error, REVIEW_WORDS.searchFailed)}</Muted>
          <Button label={REVIEW_WORDS.searchAgain} size="sm" variant="secondary" fullWidth={false} onPress={() => void query.refetch()} />
        </>
      ) : term && !found.length ? (
        <Muted>{query.isFetching ? '…' : REVIEW_WORDS.noProducts}</Muted>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm },
  title: { flex: 1, color: colors.text, fontSize: typography.size.md, fontWeight: typography.weight.semibold },
  content: { padding: spacing.base },
  row: { minHeight: 48, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.borderLight, justifyContent: 'center' },
  name: { color: colors.text, fontSize: typography.size.base },
});
