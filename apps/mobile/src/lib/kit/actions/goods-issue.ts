import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, isGone } from '@/lib/kit/step-rules';

export type GoodsIssueFacts = { id: string; giNumber: string; status: string };
export type GoodsIssueAction = 'post' | 'change' | 'delete';

const isDraft = ({ status }: GoodsIssueFacts): boolean => status === 'DRAFT';
/** Why an issue can no longer be changed, or null while it can. */
export const issueIsOver = (issue: GoodsIssueFacts): string | null => (isDraft(issue) ? null : `${issue.giNumber} is posted, so it can’t be changed.`);

export const GOODS_ISSUE_ACTIONS: readonly RecordAction<GoodsIssueFacts, GoodsIssueAction>[] = [
  {
    id: 'post',
    label: 'Post issue',
    icon: 'checkmark',
    when: isDraft,
    may: needs('goods_issue:create'),
    step: {
      ask: ({ giNumber }) => ({ title: `Post issue ${giNumber}?`, message: 'Stock goes down.', confirmLabel: 'Post issue' }),
      done: ({ giNumber }) => `Issue ${giNumber} posted. Stock updated.`,
      stands: inState('POSTED'),
    },
  },
  { id: 'change', label: 'Change', icon: 'create-outline', isAside: true, when: isDraft, may: needs('goods_issue:create') },
  {
    id: 'delete',
    label: 'Delete draft',
    icon: 'trash-outline',
    tone: 'danger',
    when: isDraft,
    may: needs('goods_issue:create'),
    step: {
      ask: ({ giNumber }) => ({ title: `Delete ${giNumber}?`, message: 'Nothing has left the stock yet. This can’t be undone.', confirmLabel: 'Delete draft', cancelLabel: 'Keep it', tone: 'danger' }),
      done: ({ giNumber }) => `${giNumber} deleted`,
      stands: isGone,
      isLast: true,
    },
  },
];
