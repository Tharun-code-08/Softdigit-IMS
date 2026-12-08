import type { ReactNode } from 'react';
import { FileText, type LucideIcon } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { EmptyState } from './empty-state';
import { FormErrorBanner } from './form-error-banner';
import { LoadingSkeleton } from './loading-skeleton';

type QueryLike<T> = {
  data: T | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
};

type QueryStateProps<T> = {
  query: QueryLike<T>;
  /** What is being loaded, for messages: "bank accounts". */
  what: string;
  children: (data: T) => ReactNode;
  /** When the data counts as empty. Defaults to an empty array. */
  isEmpty?: (data: T) => boolean;
  /** Replaces the default empty state. */
  empty?: ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: LucideIcon;
  emptyAction?: ReactNode;
  /** Replaces the default skeleton. */
  loading?: ReactNode;
  rows?: number;
  cols?: number;
  /** Return a node to show instead of the error banner for an expected error (e.g. 409 "books not set up"). */
  renderError?: (error: unknown) => ReactNode | undefined;
};

const defaultIsEmpty = (data: unknown) => Array.isArray(data) && data.length === 0;

/**
 * Loading, failed and empty states for one query, so a failed request never
 * reads as "nothing here" or spins forever. Children render only with data.
 */
export function QueryState<T>({
  query,
  what,
  children,
  isEmpty = defaultIsEmpty,
  empty,
  emptyTitle,
  emptyDescription,
  emptyIcon = FileText,
  emptyAction,
  loading,
  rows = 4,
  cols = 4,
  renderError,
}: QueryStateProps<T>) {
  if (query.isError) {
    const custom = renderError?.(query.error);
    if (custom !== undefined && custom !== null) return <>{custom}</>;
    return (
      <FormErrorBanner
        message={getApiErrorMessage(query.error, `Could not load the ${what}.`)}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (query.isLoading || query.data === undefined) {
    return <>{loading ?? <LoadingSkeleton rows={rows} cols={cols} />}</>;
  }
  if (isEmpty(query.data)) {
    return (
      <>
        {empty ?? (
          <EmptyState
            className="py-10"
            icon={emptyIcon}
            title={emptyTitle ?? `No ${what} yet`}
            description={emptyDescription}
            action={emptyAction}
          />
        )}
      </>
    );
  }
  return <>{children(query.data)}</>;
}

/** Inline error line for a secondary query feeding one section of a page. */
export function QueryErrorLine({ error, what, onRetry }: { error: unknown; what: string; onRetry?: () => void }) {
  return <FormErrorBanner className="text-xs" message={getApiErrorMessage(error, `Could not load the ${what}.`)} onRetry={onRetry} />;
}
