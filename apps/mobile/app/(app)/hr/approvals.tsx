import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrAnswersOnly } from '@/components/hr/HrAnswersOnly';
import { HrApprovalsList } from '@/components/hr/HrApprovalsList';
import { HrDecidedList } from '@/components/hr/HrDecidedList';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, Screen } from '@/components/ui';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { useHrApprovalCounts, useHrApprovals } from '@/hooks/use-hr-approvals';
import { useHrLeaveOn, useHrSettingKeys, useHrShops } from '@/hooks/use-hr-setup';
import type { PagedList } from '@/hooks/use-paged-list';
import { forOwnerWords, kindsOf, TAB_LABEL, tabInAddress, tabsOf } from '@/lib/hr/approval-kinds';
import { NO_SHOP, type HrApprovalsAsked, type HrTab } from '@/lib/hr/approval-line';
import { KIND } from '@/lib/hr/approval-text';
import { companyToday } from '@/lib/hr/clock';
import { linkedPage } from '@/lib/hr/hr-pages';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

const TEXT = {
  shops: 'Could not load the list of shops.',
  ownerAlone: 'Only what waits for the Owner alone.',
  showAll: 'Show everything',
};

const withCount = (label: string, count: number | undefined) => (count ? `${label} (${count})` : label);

/** Everything that waits for HR about attendance, leave and phones, what managers have to answer, and what was decided. */
export default function HrApprovalsScreen() {
  return (
    <Screen style={styles.screen}>
      <HrAnswersOnly>
        <Approvals />
      </HrAnswersOnly>
    </Screen>
  );
}

type Address = { tab?: string; kind?: string; shop?: string; for?: string; open?: string; leave?: string; permission?: string };

/**
 * `for=owner`: only what nobody but the Owner can decide. What is chosen stands in the address, as on the website, so that a
 * link can open a part. `open`, `leave` and `permission` name a page that opens over the list.
 */
function Approvals() {
  const params = useLocalSearchParams<Address>();
  useLinkedPage(params);
  const isOwner = useAuthStore((s) => s.user?.role === 'OWNER');
  const shops = useHrShops();
  const settings = useHrSettingKeys().data;
  const leave = useHrLeaveOn().data?.available;
  // Without a shop: these numbers are there already for the page before, and say whether the company has extra time.
  const everywhere = useHrApprovalCounts().data;
  const sender = useHrSender();

  const { tabs, tab } = tabsOf(leave, params.tab);
  const extra = everywhere && everywhere.extra === true;
  const kinds = kindsOf({ leave, permission: settings?.includes('PERMISSION_LIMITS'), closesMonths: settings?.includes('CLOSE_FROM'), extra }, params.kind, tab);
  const kind = kinds.find((one) => one === params.kind);
  const shopId = params.shop || undefined;
  // What managers have and what was decided is not divided like this.
  const forOwner = params.for === 'owner' && tab === 'WAITING';
  const counts = useHrApprovalCounts({ shopId, forOwner });
  const { total, withManagers, kinds: ofKind, forOwner: ofOwner = 0 } = counts.data ?? {};
  // The number is about every kind, so it says nothing true beside the lines of one.
  const ownersPart = tab !== 'WAITING' || forOwner || kind ? null : forOwnerWords(ofOwner, isOwner);

  const showAll = () => router.setParams({ kind: undefined, shop: undefined, for: undefined });
  /** Another list is new, and the numbers are to be as new. */
  function show(next: Address) {
    router.setParams(next);
    void counts.refetch();
  }

  return (
    <>
      <FilterChips value={tab} onChange={(next) => show({ tab: tabInAddress(next as HrTab) })} options={tabs.map((one) => ({ value: one, label: withCount(TAB_LABEL[one], one === 'MANAGERS' ? withManagers : undefined) }))} />
      <SelectField
        label="Shop"
        value={shopId ?? ''}
        onChange={(next) => router.setParams({ shop: next || undefined })}
        options={[{ value: '', label: 'All shops' }, ...(shops.data ?? []).map(({ id, name }) => ({ value: id, label: name })), { value: NO_SHOP, label: 'No shop' }]}
      />
      {shops.isError && !shops.data ? <StaleNotice message={TEXT.shops} onRetry={() => void shops.refetch()} /> : null}
      <FilterChips
        value={kind ?? ''}
        onChange={(next) => show({ kind: next || undefined })}
        options={[
          { value: '', label: withCount('All', tab === 'WAITING' ? total : tab === 'MANAGERS' ? withManagers : undefined) },
          // Nobody counts what managers have, or what was decided, by its kind.
          ...kinds.map((one) => ({ value: one, label: withCount(KIND[one].many, tab === 'WAITING' ? ofKind?.[one] : undefined) })),
        ]}
      />
      {forOwner ? (
        <Part text={TEXT.ownerAlone} button={TEXT.showAll} onPress={showAll} />
      ) : ownersPart ? (
        <Part text={ownersPart.text} button={ownersPart.button} onPress={() => router.setParams({ for: 'owner' })} />
      ) : null}
      {/* Another list starts with nothing chosen. */}
      <Lines key={`${tab} ${kind} ${shopId} ${forOwner}`} tab={tab} asked={{ kind, shopId, forOwner }} counts={counts} sender={sender} hasExtra={extra === true} onShowAll={showAll} />
    </>
  );
}

/** A page that a link names opens once, and going back from it leads to the list. */
function useLinkedPage({ open, leave, permission }: Address): void {
  useEffect(() => {
    if (!open && !leave && !permission) return;
    const page = linkedPage({ open, leave, permission }, companyToday());
    // First out of the address of this page, which is the one in front until the other one opens.
    router.setParams({ open: undefined, leave: undefined, permission: undefined });
    if (page) router.push(page);
  }, [open, leave, permission]);
}

type LinesProps = { tab: HrTab; asked: HrApprovalsAsked; counts: ReturnType<typeof useHrApprovalCounts>; sender: HrSender; hasExtra: boolean; onShowAll: () => void };

function Lines({ tab, ...rest }: LinesProps) {
  return tab === 'DECIDED' ? <DecidedLines {...rest} /> : <OpenLines tab={tab} {...rest} />;
}

/** Pulling the list down reads the numbers again too. */
const withCounts = <T,>(list: PagedList<T>, counts: LinesProps['counts']): PagedList<T> => ({
  ...list,
  refresh: () => {
    list.refresh();
    void counts.refetch();
  },
});

function OpenLines({ tab, asked, counts, sender, hasExtra, onShowAll }: Omit<LinesProps, 'tab'> & { tab: 'WAITING' | 'MANAGERS' }) {
  const list = withCounts(useHrApprovals(tab, asked, counts), counts);
  return <HrApprovalsList tab={tab} list={list} asked={asked} sender={sender} hasExtra={hasExtra} onShowAll={onShowAll} />;
}

function DecidedLines({ asked, counts, onShowAll }: Omit<LinesProps, 'tab'>) {
  const list = withCounts(useHrApprovals('DECIDED', asked, counts), counts);
  return <HrDecidedList list={list} asked={asked} onShowAll={onShowAll} />;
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
