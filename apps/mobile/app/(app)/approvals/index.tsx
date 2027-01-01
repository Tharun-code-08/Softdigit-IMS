import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApprovalCard } from '@/components/ApprovalCard';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { StepNotes } from '@/components/kit/StepNotes';
import { RejectApprovalSheet } from '@/components/RejectApprovalSheet';
import { Muted, Screen } from '@/components/ui';
import { useApprovalCount, useApprovalList } from '@/hooks/use-approvals';
import { useDecisions } from '@/hooks/use-decisions';
import { useListAddress } from '@/hooks/use-list-address';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { approvalTitle, decisionFor, isMoneyApproval, type ApprovalBox, type ApprovalRequest, type DecidedStatus } from '@/lib/approval-rules';
import { countLabel } from '@/lib/notification-rules';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

const BOXES = ['waiting', 'sent', 'decided'] as const satisfies readonly ApprovalBox[];
const DECIDED = ['APPROVED', 'REJECTED'] as const satisfies readonly DecidedStatus[];
const DECIDED_CHIPS = [{ value: 'APPROVED', label: 'Approved' }, { value: 'REJECTED', label: 'Rejected' }];

function emptyText(box: ApprovalBox, decided: DecidedStatus, isMoneyHidden: boolean): string {
  if (isMoneyHidden) return 'Nothing else to approve';
  if (box === 'waiting') return 'You’re all caught up. Nothing is waiting on you.';
  if (box === 'sent') return 'You have not asked for any approval';
  return decided === 'APPROVED' ? 'Nothing approved yet' : 'Nothing rejected yet';
}

/**
 * Approvals: waiting on this person, sent by them and decided by them. A tap opens the page of one, with who asked, the comments and
 * the document. Journal and payment entries are approved only there, with their lines on the screen, and stock counts on their own page.
 */
export default function ApprovalsScreen() {
  const { asked, change } = useListAddress({ box: BOXES, status: DECIDED }, ['box', 'status']);
  const box: ApprovalBox = asked.box ?? 'waiting';
  const decided: DecidedStatus = asked.status ?? 'APPROVED';
  const list = useApprovalList(box, decided);
  const count = useApprovalCount();
  const userId = useAuthStore((s) => s.user?.id);
  const isReadOnly = useReadOnlyPlan();
  const decisions = useDecisions();
  const { step, about } = decisions;
  const [rejecting, setRejecting] = useState<ApprovalRequest | null>(null);
  const insets = useSafeAreaInsets();

  // With money approvals switched off for phones, journal and payment entries are not listed here.
  const isMoneyOff = usePhoneSwitchedOff('money-approvals');
  const rows = isMoneyOff ? list.rows.filter(({ approvalType }) => !isMoneyApproval(approvalType)) : list.rows;
  const isMoneyHidden = rows.length < list.rows.length;
  // Every row so far is left out: the ones to show may be on a later page, which scrolling cannot ask for.
  const isAllHidden = isMoneyHidden && rows.length === 0;
  useEffect(() => {
    if (isAllHidden) list.loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAllHidden, list.rows.length, list.loadingMore]);

  function refresh() {
    list.refresh();
    void count.refetch();
  }
  // The server's count has the money approvals in it that are not listed here, so it is left out with them.
  const waiting = count.data && !isMoneyOff ? `Waiting (${countLabel(count.data)})` : 'Waiting';
  const hasNotes = step.refusal !== null || step.other !== null || step.unknown !== null;

  return (
    <Screen style={styles.screen}>
      <ListPage
        list={{ ...list, rows, refresh }}
        about="the approvals"
        part={`${box} ${decided}`}
        shown={isMoneyHidden ? 'Money approvals are not available on the phone right now.' : undefined}
        empty={{ icon: 'checkmark-circle-outline', message: emptyText(box, decided, isMoneyHidden) }}
        bar={hasNotes && !rejecting ? (
          <View style={[styles.notes, { paddingBottom: insets.bottom + spacing.sm }]}>
            {about ? <Muted>{`About ${approvalTitle(about)}`}</Muted> : null}
            <StepNotes step={step} />
          </View>
        ) : undefined}
        renderItem={(approval) => (
          <ApprovalCard
            approval={approval}
            box={box}
            decision={decisionFor(approval, userId, isReadOnly)}
            isApproving={step.busy === 'approve' && about?.id === approval.id}
            isHeld={decisions.isHeld(approval)}
            onOpen={() => router.push(`/approvals/${approval.id}` as Href)}
            onApprove={() => void decisions.approve(approval)}
            onReject={() => {
              // What is not known yet stays, to be looked up.
              if (!step.unknown) step.clear();
              setRejecting(approval);
            }}
          />
        )}
      >
        <FilterChips
          value={box}
          onChange={(next) => change({ box: next })}
          options={[{ value: 'waiting', label: waiting }, { value: 'sent', label: 'Sent' }, { value: 'decided', label: 'Decided' }]}
        />
        {box === 'decided' ? <FilterChips value={decided} onChange={(next) => change({ status: next })} options={DECIDED_CHIPS} /> : null}
      </ListPage>
      {rejecting ? <RejectApprovalSheet approval={rejecting} decisions={decisions} onClose={() => setRejecting(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  notes: { gap: spacing.xs, paddingTop: spacing.sm },
});
