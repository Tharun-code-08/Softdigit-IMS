import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState } from '@/lib/kit/step-rules';

export type GoodsIssueFacts = { id: string; giNumber: string; status: string };
export type GoodsIssueAction = 'post';

export const GOODS_ISSUE_ACTIONS: readonly RecordAction<GoodsIssueFacts, GoodsIssueAction>[] = [
  {
    id: 'post',
    label: 'Post issue',
    icon: 'checkmark',
    when: ({ status }) => status === 'DRAFT',
    may: needs('goods_issue:create'),
    step: {
      ask: ({ giNumber }) => ({ title: `Post issue ${giNumber}?`, message: 'Stock goes down.', confirmLabel: 'Post issue' }),
      done: ({ giNumber }) => `Issue ${giNumber} posted. Stock updated.`,
      stands: inState('POSTED'),
    },
  },
];
