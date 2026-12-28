import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { emptyDraft, isEmptyDraft, postComment, uploadingLabel, type RecordKind } from '@/lib/comment-outbox';

/** The comment typed on a create form, sent once the record exists. `open` is false while the form is not shown. */
export function useCommentOnCreate(kind: RecordKind, open = true) {
  const [draft, setDraft] = useState(emptyDraft);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState('');
  // A form opened again is for another record.
  useEffect(() => {
    if (!open) setDraft(emptyDraft());
  }, [open]);

  /** Never throws: the record is saved whether or not its comment arrives. */
  const send = async (recordId: string) => {
    if (isEmptyDraft(draft)) return;
    setSending(true);
    const result = await postComment(kind, recordId, draft, (position, total) => setProgress(uploadingLabel(position, total)));
    setProgress('');
    setDraft(emptyDraft());
    setSending(false);
    if (!result.sent) toast.warning('Saved. Your comment was not posted; open the record to try again.');
    else if (result.failed) toast.warning('Saved. Some files were not uploaded; open the record to try again.');
  };

  return { draft, setDraft, sending, progress, written: !isEmptyDraft(draft), send };
}
