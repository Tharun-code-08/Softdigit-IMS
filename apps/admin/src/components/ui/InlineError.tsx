import { errorMessage } from '@/lib/api';
import { buttonClass } from './button';

/** A failed load or action, in the API's words, with an optional retry. */
export function InlineError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
      <span>{errorMessage(error)}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className={buttonClass('secondary', 'sm')}>
          Try again
        </button>
      )}
    </div>
  );
}
