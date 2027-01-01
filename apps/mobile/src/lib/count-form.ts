/** The form that starts a stock count. Pure rules, tested in count-form.test.ts. */
import type { FieldErrors } from '@/lib/errors';
import type { CountType } from '@/lib/stock-count';

export type CountForm = { shopId: string; countType: CountType; category: string; approverId: string; remarks: string };
/** What is sent. An earlier version of the app named no shop: its counts are made in the shop that the person belongs to. */
export type NewStocktake = { shopId?: string; countType: CountType; categoryFilter?: string; approvalAssigneeId: string; remarks?: string; counterId: string };

export const emptyCount = (shopId: string): CountForm => ({ shopId, countType: 'FULL', category: '', approverId: '', remarks: '' });
/** The shop alone is not worth keeping. */
export const isEmptyCount = ({ countType, approverId, remarks }: CountForm): boolean => countType === 'FULL' && !approverId && !remarks.trim();
/** In another shop other people approve. */
export const countedIn = (shopId: string): Partial<CountForm> => ({ shopId, approverId: '' });

/** What is missing, by the fields of the form. `approvers`: who can approve a count in this shop, once that is known. */
export function countProblems({ shopId, countType, category, approverId }: CountForm, approvers: readonly { id: string }[] | undefined): FieldErrors {
  const isKnown = approverId !== '' && (approvers === undefined || approvers.some(({ id }) => id === approverId));
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop' }),
    ...(countType === 'CATEGORY' && !category.trim() ? { category: 'Choose the category to count' } : {}),
    ...(isKnown ? {} : { approverId: 'Choose who will approve this count' }),
  };
}

export const countBody = ({ shopId, countType, category, approverId, remarks }: CountForm, counterId: string): NewStocktake => ({
  shopId,
  countType,
  ...(countType === 'CATEGORY' ? { categoryFilter: category.trim() } : {}),
  approvalAssigneeId: approverId,
  ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
  counterId,
});

/** The form of an unfinished save that an earlier version of the app kept without it. */
export const shownCount = ({ shopId = '', countType, categoryFilter = '', approvalAssigneeId, remarks = '' }: NewStocktake): CountForm => ({ shopId, countType, category: categoryFilter, approverId: approvalAssigneeId, remarks });
