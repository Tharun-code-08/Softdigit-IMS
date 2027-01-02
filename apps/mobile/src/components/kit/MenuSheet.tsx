import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type AccessibilityRole } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { IconButton } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * A window from the bottom of the screen to choose from. A tap beside it closes it, as nothing is typed in it: where something is, it is a `Sheet`. What
 * stands in it is there only while it is open.
 */
export function MenuSheet({ visible, title, listRole, onClose, children }: {
  visible: boolean;
  title: string;
  /** What the rows are together, such as 'radiogroup'. */
  listRole?: AccessibilityRole;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <AppModal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.base }]} accessibilityViewIsModal>
        <View style={styles.handle} />
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          <IconButton icon="close" variant="plain" accessibilityLabel="Close" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={styles.list} accessibilityRole={listRole}>{children}</ScrollView>
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '70%',
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: spacing.sm,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: spacing.xs },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingLeft: spacing.lg, paddingRight: spacing.sm, marginBottom: spacing.xs },
  title: { flex: 1, fontSize: typography.size.lg, fontWeight: '600', color: colors.text },
  list: { paddingHorizontal: spacing.sm },
});
