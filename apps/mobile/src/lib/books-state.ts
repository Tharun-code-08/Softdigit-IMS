/**
 * Why an accounting report can or cannot be shown, so that a report that cannot be worked out says
 * so instead of showing zeros. The four reasons are kept apart, and a request that only failed is
 * never taken for one of the first three. Pure rules, tested in books-state.test.ts.
 */
import { moduleBlockedMessage, type ModuleBlock } from '@/lib/auth/access-state';
import { describeError } from '@/lib/errors';

export type BooksState =
  | { kind: 'ready' }
  | { kind: 'loading' }
  | { kind: 'not-in-plan'; title: string; message: string }
  | { kind: 'switched-off'; title: string; message: string }
  | { kind: 'no-permission'; title: string; message: string }
  | { kind: 'not-started'; title: string; message: string }
  | { kind: 'failed'; title: string; message: string };

const NOT_IN_PLAN = 'Not in your plan';
const NOT_ALLOWED = 'Not part of your role';
const ROLE_MESSAGE = 'Your role does not include the accounting reports. Ask your administrator for access.';
export const BOOKS_NOT_STARTED = 'Books are not set up yet';
export const BOOKS_NOT_STARTED_MESSAGE = 'Set up your books on the website. This report shows here after that.';

export type BooksInput = {
  /** The accounting module as `/me/config` reports it; absent until it has loaded. */
  module?: ModuleBlock;
  /** The person may see accounting reports. */
  canReport: boolean;
  status: {
    /** `books` from GET /accounting/status: NOT_SET_UP, SETTING_UP or ACTIVE. */
    books?: string | null;
    loading: boolean;
    error: unknown;
  };
};

export function booksState({ module, canReport, status }: BooksInput): BooksState {
  if (module && !module.usable) {
    const message = moduleBlockedMessage(module);
    if (module.blockedBy === 'plan') return { kind: 'not-in-plan', title: NOT_IN_PLAN, message };
    if (module.blockedBy === 'config') return { kind: 'switched-off', title: 'Accounting is switched off', message };
    return { kind: 'no-permission', title: NOT_ALLOWED, message: ROLE_MESSAGE };
  }
  if (!canReport) return { kind: 'no-permission', title: NOT_ALLOWED, message: ROLE_MESSAGE };
  // An answer already here is used, also when asking again failed.
  if (status.books) {
    return status.books === 'ACTIVE' ? { kind: 'ready' } : { kind: 'not-started', title: BOOKS_NOT_STARTED, message: BOOKS_NOT_STARTED_MESSAGE };
  }
  if (status.loading) return { kind: 'loading' };
  if (!status.error) return { kind: 'ready' };
  const refusal = describeError(status.error, 'Could not check your books.');
  if (refusal.code?.startsWith('PLAN_')) return { kind: 'not-in-plan', title: NOT_IN_PLAN, message: refusal.message };
  if (refusal.code === 'MODULE_DISABLED') return { kind: 'switched-off', title: 'Accounting is switched off', message: refusal.message };
  // Refused the status but perhaps not the report (a role of the workspace's own): the report answers for itself.
  if (refusal.status === 403) return { kind: 'ready' };
  return { kind: 'failed', title: 'Could not load', message: refusal.message };
}

/**
 * Whether customers' unpaid bills stand in for the ageing: the books are not there to give it, for
 * a reason that does not keep this person from seeing what customers owe. A trial is one such case.
 */
export function usesBillAgeing(state: BooksState, canSeeReports: boolean): boolean {
  return canSeeReports && (state.kind === 'not-in-plan' || state.kind === 'switched-off' || state.kind === 'not-started' || state.kind === 'no-permission');
}
