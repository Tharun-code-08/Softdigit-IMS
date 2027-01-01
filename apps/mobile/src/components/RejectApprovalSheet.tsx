import { useRef } from 'react';
import { StepSheet } from '@/components/kit/StepSheet';
import type { Decisions } from '@/hooks/use-decisions';
import { approvalTitle, type ApprovalRequest } from '@/lib/approval-rules';

/** Rejects a request with a reason that whoever asked can act on. It is there only while it is open. */
export function RejectApprovalSheet({ approval, decisions, onClose }: {
  approval: ApprovalRequest;
  decisions: Decisions;
  /** `isRejected`: it was done here. */
  onClose: (isRejected: boolean) => void;
}) {
  const isRejected = useRef(false);
  return (
    <StepSheet
      title={`Reject ${approvalTitle(approval)}?`}
      reason={{ label: 'Reason for rejection', hint: approval.requester?.name ? `${approval.requester.name} reads it.` : 'Whoever asked reads it.' }}
      isDanger
      confirmLabel="Reject"
      step={decisions.step}
      onConfirm={async (reason) => {
        const result = await decisions.reject(approval, reason);
        isRejected.current = result.end === 'done';
        return result;
      }}
      onClose={() => onClose(isRejected.current)}
    />
  );
}
