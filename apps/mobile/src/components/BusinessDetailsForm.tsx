import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { api } from '@/api/client';
import { ErrorState } from '@/components/ErrorState';
import { Button, Input, Muted, colors } from '@/components/ui';
import { shopKeys, useShops, type Shop } from '@/hooks/use-shops';
import { businessProblems, businessRequests, businessStart, type BusinessForm, type BusinessProblems, type BusinessRecords } from '@/lib/business-details';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

const TEXT = {
  yourName: 'Your name',
  businessName: 'Business name',
  gstin: 'GSTIN (if registered)',
  address: 'Address',
  note: 'These are printed on your bills.',
  otherBranches: 'Other branches are changed on the website.',
  loadFailed: 'Could not load your business details.',
  failed: 'Could not save. Try again.',
};

type Company = { companyName?: string | null; address?: string | null };
type ShopWithTax = Shop & { taxId?: string | null };

/** The name a new workspace is given until somebody types the business's own. */
const PLACEHOLDER_NAME = /['’]s Workspace$/;

/** The business's name, GSTIN and address, saved to the company, one shop and the person's name. */
export function BusinessDetailsForm({ submitLabel, onSaved }: { submitLabel: string; onSaved: () => void }) {
  const user = useAuthStore((s) => s.user);
  const companyId = user?.companyId;
  const company = useQuery({
    queryKey: ['company', companyId],
    enabled: !!companyId,
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => unwrapData<Company>((await api.get(`/companies/${companyId}`)).data),
  });
  const shops = useShops();

  if (company.isLoading || shops.isLoading) return <ActivityIndicator color={colors.primary} />;
  // A blank form would read as "nothing is set", and saving it would lose what is.
  if (!company.data || !shops.data) {
    return (
      <ErrorState
        message={TEXT.loadFailed}
        onRetry={() => {
          void company.refetch();
          void shops.refetch();
        }}
      />
    );
  }

  const active = shops.data.filter((s) => s.isActive);
  const shop = (active.find((s) => s.id === user?.shopId) ?? active[0]) as ShopWithTax | undefined;
  const name = company.data.companyName ?? '';
  return (
    <Fields
      records={{
        yourName: user?.name ?? '',
        companyName: PLACEHOLDER_NAME.test(name) ? '' : name,
        companyAddress: company.data.address ?? '',
        shopAddress: shop ? (shop.address ?? '') : null,
        gstin: shop?.taxId ?? '',
      }}
      shopId={shop?.id}
      branch={shop && active.length > 1 ? shop.shopName : null}
      submitLabel={submitLabel}
      onSaved={onSaved}
    />
  );
}

function Fields({
  records,
  shopId,
  branch,
  submitLabel,
  onSaved,
}: {
  records: BusinessRecords;
  shopId: string | undefined;
  /** The branch the address and GSTIN belong to, when there is more than one. */
  branch: string | null;
  submitLabel: string;
  onSaved: () => void;
}) {
  const client = useQueryClient();
  // What was loaded when the form opened: changes are worked out against it.
  const [loaded] = useState(records);
  const [form, setForm] = useState(() => businessStart(records));
  const [problems, setProblems] = useState<BusinessProblems>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (key: keyof BusinessForm) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setProblems((p) => ({ ...p, [key]: undefined }));
    setError(null);
  };
  const label = (words: string) => (branch ? `${words}: ${branch}` : words);

  async function save() {
    const found = businessProblems(form, businessStart(loaded));
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const companyId = useAuthStore.getState().user?.companyId;
    if (!companyId) return setError(TEXT.failed);
    setBusy(true);
    setError(null);
    try {
      // Each part is the same however often it is sent, so a failure is simply tried again.
      const requests = businessRequests(form, loaded);
      if (requests.company) await api.patch(`/companies/${companyId}`, requests.company);
      if (requests.shop && shopId) await api.patch(`/shops/${shopId}`, requests.shop);
      if (requests.profile) await api.patch('/auth/profile', requests.profile);
      const companyName = requests.company?.companyName;
      useAuthStore.setState((state) =>
        state.user
          ? {
              user: {
                ...state.user,
                name: requests.profile?.name ?? state.user.name,
                workspaces: state.user.workspaces?.map((w) => (companyName && w.companyId === companyId ? { ...w, companyName } : w)),
              },
            }
          : {},
      );
      void client.invalidateQueries({ queryKey: shopKeys.all });
      onSaved();
    } catch (err) {
      setError(describeError(err, TEXT.failed).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.form}>
      <Input label={TEXT.yourName} value={form.yourName} onChangeText={set('yourName')} error={problems.yourName} autoCapitalize="words" />
      <Input label={TEXT.businessName} value={form.businessName} onChangeText={set('businessName')} error={problems.businessName} />
      {shopId ? (
        <Input label={label(TEXT.gstin)} value={form.gstin} onChangeText={set('gstin')} error={problems.gstin} autoCapitalize="characters" autoCorrect={false} maxLength={20} />
      ) : null}
      <Input label={label(TEXT.address)} value={form.address} onChangeText={set('address')} error={problems.address} multiline />
      <Muted>{branch ? `${TEXT.note} ${TEXT.otherBranches}` : TEXT.note}</Muted>
      {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
      <Button label={submitLabel} size="lg" loading={busy} onPress={() => void save()} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  error: { color: colors.dangerSolid, fontSize: 14 },
});
