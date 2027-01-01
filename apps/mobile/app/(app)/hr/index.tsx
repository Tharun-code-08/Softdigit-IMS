import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AppBar } from '@/components/AppBar';
import { HrAnswersOnly } from '@/components/hr/HrAnswersOnly';
import { ListGroup } from '@/components/ListGroup';
import { Badge, IconCircle, ListRow, Muted, Screen } from '@/components/ui';
import { useSectionLinks } from '@/hooks/use-apps';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrApprovalCounts, useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { waitingWords } from '@/lib/hr/approval-counts';
import { hrKeys } from '@/lib/hr/hr-keys';
import { colors, spacing } from '@/theme';

const TEXT = {
  countFailed: 'Could not load how many wait',
  rest: 'The rest of HR is still on the website.',
};

/** The first page of HR: what it has in this app so far. */
export default function HrHome() {
  const queryClient = useQueryClient();
  const links = useSectionLinks('hr', 'hr-people');
  const { answersApprovals } = useHrRights();
  const attendance = useHrAttendanceOn(answersApprovals);
  const counts = useHrApprovalCounts({ enabled: answersApprovals && attendance.data === true });
  const waiting = counts.data?.total ?? 0;
  const line = counts.data ? waitingWords(waiting) : counts.isError ? TEXT.countFailed : undefined;

  return (
    <Screen style={styles.screen}>
      <AppBar title="HR" app="hr" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={counts.isRefetching} onRefresh={() => void queryClient.invalidateQueries({ queryKey: hrKeys.all })} tintColor={colors.primary} />}
      >
        <HrAnswersOnly>
          <ListGroup>
            {links.map((link) => (
              <ListRow
                key={link.id}
                left={<IconCircle name={link.icon} tone={waiting > 0 ? 'warning' : 'default'} size={36} />}
                title={link.label}
                subtitle={line ?? link.description}
                right={waiting > 0 ? <Badge label={String(waiting)} tone="primary" /> : undefined}
                onPress={() => router.push(link.route)}
              />
            ))}
          </ListGroup>
        </HrAnswersOnly>
        <Muted style={styles.rest}>{TEXT.rest}</Muted>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, paddingBottom: spacing['2xl'] },
  rest: { textAlign: 'center' },
});
