import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { PermissionGate } from '@/components/PermissionGate';
import { ErrorState } from '@/components/ErrorState';
import { SelectField } from '@/components/SelectField';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { Button, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { useProductCategories } from '@/hooks/use-catalogue';
import { useSaveOnce } from '@/hooks/use-save-once';
import { stockCountKeys, useApprovers, useCreateStocktake, type NewStocktake } from '@/hooks/use-stock-count';
import type { CountType, Stocktake } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';
import { haptics } from '@/lib/haptics';
import { colors, spacing, typography } from '@/theme';
import { showToast } from '@/components/Toast';

const TYPES: { key: CountType; label: string; hint: string }[] = [
  { key: 'FULL', label: 'Full count', hint: 'Every product stocked at your shop.' },
  { key: 'CATEGORY', label: 'One category', hint: 'Only products in the category you choose.' },
];

export default function NewStockCountScreen() {
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const [countType, setCountType] = useState<CountType>('FULL');
  const [category, setCategory] = useState('');
  const [approverId, setApproverId] = useState('');
  const [remarks, setRemarks] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const approvers = useApprovers(true);
  const categories = useProductCategories(countType === 'CATEGORY');
  const create = useCreateStocktake();
  // The server lists only people who may approve counts in this shop, and leaves out the person asking.
  const choices = approvers.data ?? [];

  const save = useSaveOnce<NewStocktake, Stocktake>({
    form: 'stock-count-new',
    send: (body, key) => create.mutateAsync({ body, key }),
    onSaved: (saved, screenOpen) => {
      void qc.invalidateQueries({ queryKey: stockCountKeys.all });
      showToast('Count started');
      if (screenOpen()) router.replace(`/stock-count/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  // While the end of a save is not known, the form shows exactly what was sent.
  useEffect(() => {
    const body = save.unknown?.body;
    if (!body) return;
    setCountType(body.countType);
    setCategory(body.categoryFilter ?? '');
    setApproverId(body.approvalAssigneeId);
    setRemarks(body.remarks ?? '');
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  function change(apply: () => void) {
    if (save.locked) return;
    apply();
    setProblem(null);
    save.clearRefusal();
  }

  async function onStart() {
    if (!user) return;
    const found = countType === 'CATEGORY' && !category.trim() ? 'Choose the category to count.' : !approverId ? 'Choose who will approve this count.' : null;
    setProblem(found);
    if (found) return haptics.error();
    await save.submit({
      countType,
      ...(countType === 'CATEGORY' ? { categoryFilter: category.trim() } : {}),
      approvalAssigneeId: approverId,
      ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
      counterId: user.id,
    });
  }

  function startOver() {
    setCountType('FULL');
    setCategory('');
    setApproverId('');
    setRemarks('');
    setProblem(null);
  }

  const message = save.refusal?.message ?? problem;
  const names = categories.data ?? [];

  return (
    <PermissionGate permission={['shop:write', 'stock_count:write']}>
      <Screen
        footer={
          <>
            {message ? <Text style={styles.error} accessibilityRole="alert">{message}</Text> : null}
            {save.unknown ? (
              <UnknownSavePanel save={save} what="count" onStartOver={startOver} />
            ) : (
              <Button label="Start counting" onPress={() => void onStart()} loading={save.busy} disabled={!save.ready || save.locked} />
            )}
          </>
        }
      >
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <Muted>The count covers your shop. You count; someone else approves before stock is adjusted.</Muted>

          <Subtitle>What to count</Subtitle>
          <View accessibilityRole="radiogroup">
            {TYPES.map((t) => {
              const selected = countType === t.key;
              return (
                <Pressable
                  key={t.key}
                  onPress={() => change(() => setCountType(t.key))}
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
            names.length ? (
              <SelectField
                label="Category"
                required
                placeholder="Choose the category"
                value={category}
                options={names.map((name) => ({ value: name, label: name }))}
                disabled={save.locked}
                onChange={(value) => change(() => setCategory(value))}
                error={save.refusal?.fields.categoryFilter}
              />
            ) : (
              // The list could not be read: the name is typed, as on the product.
              <Input label="Category" placeholder={categories.isLoading ? 'Loading categories…' : 'Category name (as on the product)'} value={category} editable={!save.locked} onChangeText={(value) => change(() => setCategory(value))} error={save.refusal?.fields.categoryFilter} />
            )
          ) : null}

          <Subtitle>Approver</Subtitle>
          {approvers.isLoading ? (
            <Muted>Loading users…</Muted>
          ) : approvers.isError ? (
            <ErrorState message="Could not load the people who can approve a count." onRetry={() => approvers.refetch()} />
          ) : choices.length === 0 ? (
            <Muted>Nobody else can approve a count in this shop yet. Give another user stock permission on the web app first.</Muted>
          ) : (
            <View accessibilityRole="radiogroup">
              {choices.map((a) => {
                const selected = approverId === a.id;
                return (
                  <Pressable
                    key={a.id}
                    onPress={() => change(() => setApproverId(a.id))}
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

          <Input placeholder="Remarks (optional)" value={remarks} editable={!save.locked} onChangeText={(value) => change(() => setRemarks(value))} />
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  error: { color: colors.dangerSolid, fontSize: 14 },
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
});
