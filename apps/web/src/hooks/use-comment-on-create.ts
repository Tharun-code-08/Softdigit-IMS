import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  emptyDraft,
  isEmptyDraft,
  keepDraft,
  keptDraft,
  postComment,
  uploadingLabel,
  type CommentDraftValue,
  type RecordKind,
} from '@/lib/comment-outbox';

/** Stands for the record a create form has not made yet. */
const NOT_YET_MADE = 'new';

/**
 * The comment typed on a create form, sent once the record exists. `open` is false while the form is not shown.
 * `keep` is for a form that brings its entries back when the person leaves and returns: the comment and its files
 * come back with them, until the page is reloaded.
 */
export function useCommentOnCreate(kind: RecordKind, open = true, keep = false) {
  const kept = () => (keep && open ? keptDraft(kind, NOT_YET_MADE) : undefined);
  const [draft, setState] = useState(() => kept() ?? emptyDraft());
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState('');
  const setDraft = (next: CommentDraftValue) => {
    setState(next);
    if (keep) keepDraft(kind, NOT_YET_MADE, next);
  };
  const clear = () => setDraft(emptyDraft());
  // A form opened again is for another record, unless it keeps its entries.
  useEffect(() => {
    if (!open) setState(emptyDraft());
    else if (keep) {
      const again = keptDraft(kind, NOT_YET_MADE);
      if (again) setState(again);
    }
    // Only opening and closing the form decides this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Never throws: the record is saved whether or not its comment arrives. */
  const send = async (recordId: string) => {
    if (isEmptyDraft(draft)) return;
    setSending(true);
    // It belongs to this record now. One that does not arrive is kept under the record's own id.
    if (keep) keepDraft(kind, NOT_YET_MADE, emptyDraft());
    const result = await postComment(kind, recordId, draft, (position, total) => setProgress(uploadingLabel(position, total)));
    setProgress('');
    setState(emptyDraft());
    setSending(false);
    if (!result.sent) toast.warning('Saved. Your comment was not posted; open the record to try again.');
    else if (result.failed) toast.warning('Saved. Some files were not uploaded; open the record to try again.');
  };

  return { draft, setDraft, clear, sending, progress, written: !isEmptyDraft(draft), send };
}
