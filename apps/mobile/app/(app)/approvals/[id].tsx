import { useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { ApprovalComments } from '@/components/ApprovalComments';
import { DetailField } from '@/components/DetailField';
import { EntryLines } from '@/components/EntryLines';
import { Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { RejectApprovalSheet } from '@/components/RejectApprovalSheet';
import { Button, Muted } from '@/components/ui';
import { NotOnThisPhone } from '@/components/Unavailable';
import { useActions } from '@/hooks/use-actions';
import { useApproval } from '@/hooks/use-approvals';
import { useUsableApps } from '@/hooks/use-apps';
import { useDecisions } from '@/hooks/use-decisions';
import { useEntry } from '@/hooks/use-entries';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { approvalLabel, approvalStatuses, approvalTitle, approveHint, decisionFor, documentNote, documentRoute, isMoneyApproval, pendingFor, type ApprovalRequest } from '@/lib/approval-rules';
import { formatCurrency, formatDate, instantText } from '@/lib/format';
import { withoutAction, type OfferedAction } from '@/lib/kit/actions';
import { APPROVAL_ACTIONS, type ApprovalAction } from '@/lib/kit/actions/approval';
import { approvalKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

const UNSEEN = 'It can be approved once every line of the entry is shown here.';

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/approvals' as Href);
}

/**
 * One request: what it is, who asked and when, its comments, and the decision. A journal or payment entry is shown line by line, and is not
 * approved before every line is there.
 */
export default function ApprovalScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const userId = useAuthStore((s) => s.user?.id);
  const queryClient = useQueryClient();
  const isReadOnly = useReadOnlyPlan();
  const query = useApproval(id);
  const approval = query.data;
  const decisions = useDecisions(approval);
  const can = useActions(APPROVAL_ACTIONS, approval);
  const [isRejecting, setRejecting] = useState(false);

  const isMoneyOff = usePhoneSwitchedOff('money-approvals');
  const type = approval?.approvalType;
  const entryKind = type === 'JOURNAL_ENTRY' || type === 'PAYMENT_ENTRY' ? type : null;
  const entry = useEntry(entryKind ?? 'JOURNAL_ENTRY', approval?.referenceId, entryKind !== null && !isMoneyOff);
  const opensCrm = useUsableApps().includes('crm');
  // Money is not approved unseen. A role without the ledger is told so, and the server decides.
  const isUnseen = entryKind !== null && (entry.view ? entry.view.unresolved : !entry.forbidden);

  // A notification or a link leads here too, so it is asked here and not only in the list.
  if (type !== undefined && isMoneyApproval(type) && isMoneyOff) return <NotOnThisPhone />;

  function onAction({ id: action }: OfferedAction<ApprovalRequest, ApprovalAction>, now: ApprovalRequest) {
    if (action === 'reject') {
      // Why an approval was refused is not to stand in this window. What is not known yet stays, to be looked up.
      if (!decisions.step.unknown) decisions.step.clear();
      return setRejecting(true);
    }
    if (action === 'review-count') return router.push(documentRoute(now) as Href);
    return void decisions.approve(now, (isHere) => (isHere ? leave() : undefined));
  }
  /** Why there is no button, or what the decision does. */
  function beside(now: ApprovalRequest): string | null {
    const decision = decisionFor(now, userId, isReadOnly);
    if (decision.kind === 'decided') return null;
    if (decision.kind !== 'decide') return decision.note;
    if (!isUnseen) return approveHint(now.approvalType);
    // Over the lines it says already why it cannot be approved here.
    return entry.view ? null : UNSEEN;
  }

  return (
    <>
      <RecordPage<ApprovalRequest, ApprovalAction>
        query={query}
        about="this approval"
        head={(now) => ({ title: approvalTitle(now), statuses: approvalStatuses(now), who: now.documentNumber ? approvalLabel(now.approvalType) : null, amount: now.amount == null ? null : formatCurrency(now.amount) })}
        actions={isUnseen ? withoutAction(can, 'approve') : can}
        onAction={onAction}
        step={decisions.step}
        instead={approval ? beside(approval) : null}
        onPull={() => queryClient.invalidateQueries({ queryKey: approvalKeys.comments(id) })}
      >
        {(now) => {
          const { requester, approver, assignedTo, createdAt, requiredAt, rejectionReason, description } = now;
          // An entry is shown here, and a count that waits is opened by its own button.
          const route = entryKind || can.main?.id === 'review-count' ? null : documentRoute(now, opensCrm);
          const note = documentNote(now, opensCrm);
          return (
            <>
              <Section>
                {requester?.name ? <DetailField label="Asked by" value={requester.name} /> : null}
                {approver?.name && assignedTo !== userId ? <DetailField label="Asked of" value={approver.name} /> : null}
                <DetailField label="Asked on" value={instantText(createdAt)} />
                {decisionFor(now, userId, false).kind !== 'decided' ? <DetailField label="Waiting for" value={pendingFor(createdAt)} /> : null}
                {requiredAt ? <DetailField label="Needed by" value={formatDate(requiredAt)} /> : null}
                {rejectionReason ? <DetailField label="Why it was rejected" value={rejectionReason} /> : null}
              </Section>
              {description ? <Section title="What it is about"><Words>{description}</Words></Section> : null}
              {route ? <Button label="Open the document" icon="document-text-outline" variant="secondary" onPress={() => router.push(route as Href)} /> : null}
              {note ? <Muted>{note}</Muted> : null}
              {entryKind ? <EntryLines entry={entry} /> : null}
              <ApprovalComments approvalId={now.id} isReadOnly={isReadOnly} />
            </>
          );
        }}
      </RecordPage>
      {isRejecting && approval ? (
        <RejectApprovalSheet
          approval={approval}
          decisions={decisions}
          onClose={(isRejected) => {
            setRejecting(false);
            if (isRejected) leave();
          }}
        />
      ) : null}
    </>
  );
}
