import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrAnswersOnly } from '@/components/hr/HrAnswersOnly';
import { HrApprovalsList } from '@/components/hr/HrApprovalsList';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, Screen } from '@/components/ui';
import { useHrApprovalCounts, useHrApprovals } from '@/hooks/use-hr-approvals';
import { useHrLeaveOn, useHrSettingKeys, useHrShops } from '@/hooks/use-hr-setup';
import { forOwnerWords, kindsOf } from '@/lib/hr/approval-kinds';
import { NO_SHOP } from '@/lib/hr/approval-line';
import { KIND } from '@/lib/hr/approval-text';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

const TEXT = {
  shops: 'Could not load the list of shops.',
  ownerAlone: 'Only what waits for the Owner alone.',
  showAll: 'Show everything',
};

const withCount = (label: string, count: number | undefined) => (count ? `${label} (${count})` : label);

/** Everything that waits for HR about attendance, leave and phones, with a yes and a no. */
export default function HrApprovalsScreen() {
  return (
    <Screen style={styles.screen}>
      <HrAnswersOnly>
        <Waiting />
      </HrAnswersOnly>
    </Screen>
  );
}

/** `for=owner`: only what nobody but the Owner can decide. What is chosen stands in the address, so that a link can open a part. */
function Waiting() {
  const params = useLocalSearchParams<{ kind?: string; shop?: string; for?: string }>();
  const isOwner = useAuthStore((s) => s.user?.role === 'OWNER');
  const shops = useHrShops();
  const settings = useHrSettingKeys().data;
  const leave = useHrLeaveOn().data?.available;
  // Without a shop: these numbers are there already for the page before, and say whether the company has extra time.
  const everywhere = useHrApprovalCounts().data;

  const kinds = kindsOf(
    { leave, permission: settings?.includes('PERMISSION_LIMITS'), closesMonths: settings?.includes('CLOSE_FROM'), extra: everywhere && everywhere.extra === true },
    params.kind,
  );
  const kind = kinds.find((one) => one === params.kind);
  const shopId = params.shop || undefined;
  const forOwner = params.for === 'owner';
  const counts = useHrApprovalCounts({ shopId, forOwner });
  const list = useHrApprovals({ kind, shopId, forOwner }, counts);
  // The number is about every kind, so it says nothing true beside the lines of one.
  const ownersPart = forOwner || kind ? null : forOwnerWords(counts.data?.forOwner ?? 0, isOwner);

  const showAll = () => router.setParams({ kind: undefined, shop: undefined, for: undefined });
  function showKind(next: string) {
    router.setParams({ kind: next || undefined });
    // The list of another kind is new, and the numbers are to be as new.
    void counts.refetch();
  }
  function refresh() {
    list.refresh();
    void counts.refetch();
  }

  return (
    <>
      <SelectField
        label="Shop"
        value={shopId ?? ''}
        onChange={(next) => router.setParams({ shop: next || undefined })}
        options={[{ value: '', label: 'All shops' }, ...(shops.data ?? []).map(({ id, name }) => ({ value: id, label: name })), { value: NO_SHOP, label: 'No shop' }]}
      />
      {shops.isError && !shops.data ? <StaleNotice message={TEXT.shops} onRetry={() => void shops.refetch()} /> : null}
      <FilterChips
        value={kind ?? ''}
        onChange={showKind}
        options={[{ value: '', label: withCount('All', counts.data?.total) }, ...kinds.map((one) => ({ value: one, label: withCount(KIND[one].many, counts.data?.kinds[one]) }))]}
      />
      {forOwner ? (
        <Part text={TEXT.ownerAlone} button={TEXT.showAll} onPress={showAll} />
      ) : ownersPart ? (
        <Part text={ownersPart.text} button={ownersPart.button} onPress={() => router.setParams({ for: 'owner' })} />
      ) : null}
      <HrApprovalsList list={{ ...list, refresh }} filtered={!!kind || !!shopId || forOwner} onShowAll={showAll} />
    </>
  );
}

function Part({ text, button, onPress }: { text: string; button: string; onPress: () => void }) {
  return (
    <View style={styles.part}>
      <Text style={styles.partText}>{text}</Text>
      <Button label={button} variant="secondary" size="sm" fullWidth={false} onPress={onPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  part: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  partText: { flexGrow: 1, flexShrink: 1, flexBasis: 120, fontSize: typography.size.base, color: colors.textSecondary },
});
