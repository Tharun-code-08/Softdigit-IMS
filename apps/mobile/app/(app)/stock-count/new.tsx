import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ErrorState } from '@/components/ErrorState';
import { Button, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useApprovers, useCreateStocktake } from '@/hooks/use-stock-count';
import type { CountType } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';
import { getApiErrorMessage } from '@/lib/api-error';
import { colors, spacing, typography } from '@/theme';
import { showToast } from '@/components/Toast';

const TYPES: { key: CountType; label: string; hint: string }[] = [
  { key: 'FULL', label: 'Full count', hint: 'Every product stocked at your shop.' },
  { key: 'CATEGORY', label: 'One category', hint: 'Only products in the category you name.' },
];

export default function NewStockCountScreen() {
  const user = useAuthStore((s) => s.user);
  const [countType, setCountType] = useState<CountType>('FULL');
  const [category, setCategory] = useState('');
  const [approverId, setApproverId] = useState('');
  const [remarks, setRemarks] = useState('');
  const approvers = useApprovers(true);
  const create = useCreateStocktake();
  // The server lists only people who may approve counts in this shop, and leaves out the person asking.
  const choices = approvers.data ?? [];

  async function onStart() {
    if (!user) return;
    if (countType === 'CATEGORY' && !category.trim()) {
      Alert.alert('Category required', 'Type the category to count.');
      return;
    }
    if (!approverId) {
      Alert.alert('Approver required', 'Choose who will approve this count.');
      return;
    }
    try {
      const created = await create.mutateAsync({
        countType,
        categoryFilter: countType === 'CATEGORY' ? category.trim() : undefined,
        approvalAssigneeId: approverId,
        remarks: remarks.trim() || undefined,
        counterId: user.id,
      });
      showToast('Count started');
      router.replace(`/stock-count/${created.id}` as Href);
    } catch (err) {
      Alert.alert('Could not start', getApiErrorMessage(err));
    }
  }

  return (
    <PermissionGate permission="shop:write">
      <Screen>
        <KeyboardAvoider>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            <Muted>The count covers your shop. You count; someone else approves before stock is adjusted.</Muted>

            <Subtitle>What to count</Subtitle>
            <View accessibilityRole="radiogroup">
              {TYPES.map((t) => {
                const selected = countType === t.key;
                return (
                  <Pressable
                    key={t.key}
                    onPress={() => setCountType(t.key)}
                    style={[styles.option, selected && styles.optionSelected]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                  >
                    <Text style={[styles.optionTitle, selected && styles.optionTitleSelected]}>{t.label}</Text>
                    <Muted>{t.hint}</Muted>
                  </Pressable>
                );
              })}
            </View>
            {countType === 'CATEGORY' ? (
              <Input placeholder="Category name (as on the product)" value={category} onChangeText={setCategory} />
            ) : null}

            <Subtitle>Approver</Subtitle>
            {approvers.isLoading ? (
              <Muted>Loading users…</Muted>
            ) : approvers.isError ? (
              <ErrorState
                message="Could not load the people who can approve a count."
                onRetry={() => approvers.refetch()}
              />
            ) : choices.length === 0 ? (
              <Muted>Nobody else can approve a count in this shop yet. Give another user stock permission on the web app first.</Muted>
            ) : (
              <View accessibilityRole="radiogroup">
                {choices.map((a) => {
                  const selected = approverId === a.id;
                  return (
                    <Pressable
                      key={a.id}
                      onPress={() => setApproverId(a.id)}
                      style={[styles.option, selected && styles.optionSelected]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.optionTitle, selected && styles.optionTitleSelected]}>{a.name}</Text>
                      <Muted>{a.role.replace(/_/g, ' ').toLowerCase()}</Muted>
                    </Pressable>
                  );
                })}
              </View>
            )}

            <Input placeholder="Remarks (optional)" value={remarks} onChangeText={setRemarks} />

            <View style={styles.save}>
              <Button label="Start counting" onPress={onStart} loading={create.isPending} />
            </View>
          </ScrollView>
        </KeyboardAvoider>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  option: {
    minHeight: 56,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  optionTitle: { fontSize: typography.size.base, color: colors.text, fontWeight: typography.weight.semibold as '600' },
  optionTitleSelected: { color: colors.primary },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl },
});
