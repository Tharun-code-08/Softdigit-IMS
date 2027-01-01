import { StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HrLineHead } from '@/components/hr/HrLineHead';
import { HrListTools } from '@/components/hr/HrListTools';
import { HrStatus } from '@/components/hr/HrParts';
import { PagedList } from '@/components/PagedList';
import { Card, Muted } from '@/components/ui';
import { useApprovalsExport } from '@/hooks/use-hr-export';
import type { PagedList as PagedListState } from '@/hooks/use-paged-list';
import type { Decided, HrApprovalsAsked } from '@/lib/hr/approval-line';
import { decidedDetails, decisionStatus } from '@/lib/hr/approval-text';
import { DECIDED_DAYS, decidedFile } from '@/lib/hr/approvals-export';
import { stampText } from '@/lib/hr/clock';
import { linePage } from '@/lib/hr/hr-pages';
import { spacing } from '@/theme';

/** What was decided in the last days, by whom, and with which words. */
export function HrDecidedList({ list, asked, onShowAll }: { list: PagedListState<Decided>; asked: HrApprovalsAsked; onShowAll: () => void }) {
  const insets = useSafeAreaInsets();
  const { exporting, share } = useApprovalsExport();
  return (
    <PagedList
      list={list}
      header={list.view === 'rows' ? <HrListTools hint={`The last ${DECIDED_DAYS} days. Everything older is in the change history.`} exporting={exporting} onExport={() => void share('DECIDED', asked, decidedFile)} /> : undefined}
      failedMessage="Could not load what was decided."
      contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
      empty={
        asked.kind || asked.shopId
          ? { icon: 'filter-outline', title: 'Nothing of this was decided', message: 'Choose another kind or another shop, or show everything.', actionLabel: 'Show everything', onAction: onShowAll }
          : { icon: 'time-outline', title: 'Nothing decided yet', message: `What is decided stands here for ${DECIDED_DAYS} days.` }
      }
      renderItem={(line) => <DecidedCard line={line} />}
    />
  );
}

function DecidedCard({ line }: { line: Decided }) {
  const page = linePage(line);
  return (
    <Card style={styles.card}>
      <HrLineHead line={line} details={decidedDetails(line)} open={page && { label: `${page.label}: ${line.name}`, onPress: () => router.push(page.href) }} />
      <HrStatus status={decisionStatus(line.decision)} />
      <Muted>{`${line.by ?? 'A former user'}, ${stampText(line.at)}`}</Muted>
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  card: { gap: spacing.sm, marginBottom: 0 },
});
