import { useDocumentPreview } from '@/hooks/use-document-preview';
import { getApiErrorMessage } from '@/lib/api-error';
import { refusedPrice } from '@/lib/documents/line-prices';
import type { FieldErrors } from '@/lib/errors';
import { useIsOnline } from '@/lib/network';

type Asked = {
  /** What the server is asked with. Null while something is missing, or while nothing is to be worked out, such as for a change of the remarks. */
  body: object | null;
  /** Nothing is missing in the form, as far as it knows itself. */
  isComplete: boolean;
  /** From hooks/use-line-prices, for a form that needs the prices before it asks. */
  priced?: { ready: boolean; problem: string | null };
  /** "You’re offline. The order is kept on this phone until you’re connected." */
  offline: string;
};

/**
 * The totals that the server has worked out for what is in a form (hooks/use-document-preview), and what a save has to wait for. Nothing is
 * saved with totals of a moment ago: `isCurrent` says that they are of the form as it is now.
 */
export function useSaleTotals<T>(path: string, { body, isComplete, priced = { ready: true, problem: null }, offline }: Asked) {
  const isOnline = useIsOnline();
  const preview = useDocumentPreview<T>(path, body);
  const isCurrent = body !== null && preview.isOfNow && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const isRefused = body !== null && preview.isError && preview.isOfNow;

  /** What has to come first. What the person has to put right is no reason here: the button then shows it. */
  function waitsFor(): string | null {
    if (!isOnline) return offline;
    if (!isComplete) return null;
    if (!priced.ready) return priced.problem ?? 'Getting the prices…';
    if (body === null) return null;
    if (isRefused) return getApiErrorMessage(preview.error);
    return isCurrent ? null : 'Working out the totals…';
  }

  /** At its line, such as a price that this person may not change. */
  const marks: FieldErrors = isRefused ? refusedPrice(preview.error) : {};
  return {
    data: body === null ? undefined : preview.data,
    isCurrent,
    marks,
    /** For SaveFooter and EditFooter. */
    foot: { reason: waitsFor(), wrong: isComplete && (isRefused || priced.problem !== null) },
  };
}
