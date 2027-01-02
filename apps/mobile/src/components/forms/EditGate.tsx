import { useRef, type ReactNode } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState, Screen } from '@/components/ui';
import { useDropDraft } from '@/hooks/use-form-draft';
import { describeError } from '@/lib/errors';

type Reading<T> = { data: T | undefined; error: unknown; isError: boolean; isFetchedAfterMount: boolean; fetchStatus: 'fetching' | 'paused' | 'idle'; refetch: () => Promise<unknown> };

const isGone = ({ isError, error }: Pick<Reading<unknown>, 'isError' | 'error'>): boolean => isError && describeError(error).status === 404;

/**
 * The record as it is now, and without a signal what the phone has of it. Once it is there the form stays, also while the record is read again. `isOver`: what the phone has
 * of it is no record any more, so no form begins with it.
 */
function useRead<T>(query: Reading<T>, isOver = false): T | undefined {
  const isRead = useRef(false);
  if (!isOver && (query.isFetchedAfterMount || query.fetchStatus !== 'fetching')) isRead.current = true;
  return isRead.current ? query.data : undefined;
}

function NotRead({ query, about }: { query: Reading<unknown>; about: string }) {
  const cannotBeFound = isGone(query);
  return (
    <Screen>
      {query.isError ? (
        <ErrorState message={cannotBeFound ? `Could not find ${about}. It may have been deleted.` : `Could not load ${about}. ${describeError(query.error).message}`} onRetry={cannotBeFound ? undefined : () => void query.refetch()} />
      ) : <DetailSkeleton />}
    </Screen>
  );
}

/**
 * In front of a form that makes something of a record, such as the delivery of an order. It only reads the record: whether it is too late is for
 * the form to say (hooks/use-instead-of-form), as a save without an answer has to be settled there first.
 */
export function ReadGate<T extends object>({ query, about, children }: {
  query: Reading<T>;
  /** "this sales order" */
  about: string;
  children: (record: T) => ReactNode;
}) {
  const record = useRead(query);
  return record === undefined ? <NotRead query={query} about={about} /> : children(record);
}

/**
 * In front of the form that changes a record (hooks/use-edit-form). The form begins with the record as it is now, and without a signal
 * with what the phone has of it. Where it can no longer be changed, the page says why and the draft of the change goes, as it does with a record that was deleted.
 */
export function EditGate<T extends object>({ query, about, form, whyOver, isOffered, children }: {
  /** Read anew when the page opens (`isAnew`). */
  query: Reading<T>;
  /** "this sales order" */
  about: string;
  /** The name of the form, as useEditForm has it. */
  form: string;
  /** Why it is too late for a change, or null. */
  whyOver: (record: T) => string | null;
  /** The page of the record offers the change to this person (`isOffered`, lib/kit/actions). */
  isOffered: boolean;
  children: (record: T) => ReactNode;
}) {
  const record = useRead(query, isGone(query));
  const over = record === undefined ? null : whyOver(record);
  useDropDraft(form, over !== null || (record === undefined && isGone(query)));

  if (record === undefined) return <NotRead query={query} about={about} />;
  if (over !== null || !isOffered) return <Screen><EmptyState icon="lock-closed-outline" message={over ?? `You can’t change ${about} here.`} /></Screen>;
  return children(record);
}
