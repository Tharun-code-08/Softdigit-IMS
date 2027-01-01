import { useEffect, useState } from 'react';
import { recordCommentsApi, type CommentFile, type RecordComment, type RecordKind } from '@/api/record-comments';
import { CommentDraft, fileSize } from '@/components/comments/CommentDraft';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FilePicker } from '@/components/shared/file-picker';
import { Button } from '@/components/ui/button';
import { Download, Eye, EyeOff, Trash2 } from '@/components/ui/icons';
import { useRecordCommentActions, useRecordComments } from '@/hooks/use-record-comments';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  emptyDraft,
  failedFile,
  failedReason,
  fileProblem,
  isEmptyDraft,
  isSending,
  keepDraft,
  keptDraft,
} from '@/lib/comment-outbox';
import { formatRegionalDateTime } from '@/lib/format-money';
import { useAuthStore } from '@/store/authStore';

type Props = {
  kind: RecordKind;
  recordId: string;
  /** Where the approval's own comments are already on screen. */
  hideApproval?: boolean;
  /** Who can be told with an @ in a comment. */
  people?: { id: string; name: string }[];
};

/** The internal comments and files of one saved record. */
export function CommentsPanel(props: Props) {
  // Keyed, so that nothing written for one record shows on the next.
  return <Panel key={`${props.kind}:${props.recordId}`} {...props} />;
}

function Panel({ kind, recordId, hideApproval, people }: Props) {
  const comments = useRecordComments(kind, recordId);
  const actions = useRecordCommentActions(kind, recordId);
  const [draft, setDraft] = useState(() => keptDraft(kind, recordId) ?? emptyDraft());
  const [problem, setProblem] = useState('');
  const [toDelete, setToDelete] = useState<{ commentId: string; fileId?: string; name?: string } | null>(null);

  const write = (next: typeof draft) => {
    setDraft(next);
    keepDraft(kind, recordId, next);
  };
  const send = () => {
    setProblem('');
    actions.post.mutate(draft, {
      onSuccess: (result) => {
        if (!result.sent) return setProblem(result.error ?? 'Could not post the comment.');
        setDraft(emptyDraft());
        if (result.failed) setProblem(`${result.failed} ${result.failed === 1 ? 'file' : 'files'} did not upload. Try again below.`);
      },
    });
  };
  const rows = (comments.data ?? []).filter((row) => !(hideApproval && row.source === 'APPROVAL'));

  return (
    <section aria-label="Comments and files" className="space-y-3">
      <h3 className="text-sm font-semibold">Comments and files</h3>
      {comments.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(comments.error, 'Could not load the comments.')}
        </p>
      ) : comments.isPending ? (
        <p className="text-sm text-muted-foreground">Loading comments…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <Comment
              key={row.id}
              kind={kind}
              recordId={recordId}
              row={row}
              onRetry={(fileId, file) => actions.retry.mutate({ commentId: row.id, fileId, file })}
              onDelete={(file) => setToDelete({ commentId: row.id, fileId: file?.id, name: file?.name })}
            />
          ))}
        </ul>
      )}
      <CommentDraft value={draft} onChange={write} disabled={actions.post.isPending} people={people} />
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      {actions.remove.isError && (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(actions.remove.error, 'Could not delete.')}
        </p>
      )}
      <Button type="button" size="sm" onClick={send} disabled={isEmptyDraft(draft) || actions.post.isPending}>
        {actions.post.isPending ? actions.progress || 'Posting…' : 'Post comment'}
      </Button>
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title={toDelete?.fileId ? `Delete ${toDelete.name}?` : 'Delete this comment?'}
        description={toDelete?.fileId ? 'The file cannot be opened after this.' : 'Its files are deleted with it.'}
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={() => {
          if (toDelete) actions.remove.mutate(toDelete);
          setToDelete(null);
        }}
      />
    </section>
  );
}

function Comment({
  kind,
  recordId,
  row,
  onRetry,
  onDelete,
}: {
  kind: RecordKind;
  recordId: string;
  row: RecordComment;
  onRetry: (fileId: string, file: File) => void;
  onDelete: (file?: CommentFile) => void;
}) {
  const own = useAuthStore((state) => state.user?.id) === row.author.id;
  return (
    <li className="rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium">{row.author.name}</span>
        <span className="text-xs text-muted-foreground">{formatRegionalDateTime(row.createdAt)}</span>
        {row.source === 'APPROVAL' && <span className="rounded bg-muted px-1.5 py-0.5 text-xs">On the approval</span>}
        {row.canDelete && (
          <Button type="button" variant="ghost" size="sm" className="ml-auto" aria-label="Delete comment" onClick={() => onDelete()}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>
      {row.deleted ? (
        <p className="text-sm italic text-muted-foreground">
          Deleted by {row.deleted.byName}, {formatRegionalDateTime(row.deleted.at)}
        </p>
      ) : (
        <>
          {row.body && <p className="whitespace-pre-wrap break-words text-sm">{row.body}</p>}
          {row.files.length > 0 && (
            <ul className="mt-2 space-y-2">
              {row.files.map((file) => (
                <li key={file.id}>
                  {file.state === 'READY' ? (
                    <ReadyFile
                      kind={kind}
                      recordId={recordId}
                      commentId={row.id}
                      file={file}
                      onDelete={row.canDelete ? () => onDelete(file) : undefined}
                    />
                  ) : (
                    <PendingFile file={file} own={own} onRetry={onRetry} onDelete={row.canDelete ? () => onDelete(file) : undefined} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

function ReadyFile({
  kind,
  recordId,
  commentId,
  file,
  onDelete,
}: {
  kind: RecordKind;
  recordId: string;
  commentId: string;
  file: CommentFile;
  onDelete?: () => void;
}) {
  const [picture, setPicture] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => () => void (picture && URL.revokeObjectURL(picture)), [picture]);

  const fetched = async () => {
    setProblem('');
    try {
      return URL.createObjectURL(await recordCommentsApi.download(kind, recordId, commentId, file.id));
    } catch (error) {
      setProblem(getApiErrorMessage(error, 'Could not open the file.'));
      return null;
    }
  };
  const view = async () => {
    if (file.preview === 'image') return setPicture(picture ? null : await fetched());
    // Opened before the bytes arrive: a window opened afterwards is blocked as a pop-up.
    const tab = window.open('', '_blank');
    const url = await fetched();
    if (!url) return tab?.close();
    if (!tab) return save(url);
    tab.opener = null;
    tab.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const save = (url: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };
  const download = async () => {
    const url = await fetched();
    if (url) save(url);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-0 break-all">{file.name}</span>
        {file.size != null && <span className="shrink-0 text-muted-foreground">{fileSize(file.size)}</span>}
        {file.preview && (
          <Button type="button" variant="ghost" size="sm" aria-label={`${picture ? 'Hide' : 'View'} ${file.name}`} onClick={view}>
            {picture ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
          </Button>
        )}
        <Button type="button" variant="ghost" size="sm" aria-label={`Download ${file.name}`} onClick={download}>
          <Download className="h-4 w-4" aria-hidden="true" />
        </Button>
        {onDelete && (
          <Button type="button" variant="ghost" size="sm" aria-label={`Delete ${file.name}`} onClick={onDelete}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>
      {picture && <img src={picture} alt={file.name} className="mt-1 max-h-80 max-w-full rounded border border-border" />}
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

/** A file the comment names but the server does not have yet. */
function PendingFile({
  file,
  own,
  onRetry,
  onDelete,
}: {
  file: CommentFile;
  own: boolean;
  onRetry: (fileId: string, content: File) => void;
  onDelete?: () => void;
}) {
  const [refused, setRefused] = useState('');
  const kept = failedFile(file.id);

  const chosenAgain = ([content]: File[]) => {
    if (!content) return;
    const problem = fileProblem(content);
    setRefused(problem ?? '');
    if (!problem) onRetry(file.id, content);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="min-w-0 break-all">{file.name}</span>
      {isSending(file.id) ? (
        <span className="text-muted-foreground">Uploading…</span>
      ) : !own ? (
        <span className="text-muted-foreground">Not uploaded yet</span>
      ) : kept ? (
        <>
          <span className="text-destructive">{failedReason(file.id)}</span>
          <Button type="button" variant="outline" size="sm" aria-label={`Try ${file.name} again`} onClick={() => onRetry(file.id, kept)}>
            Try again
          </Button>
        </>
      ) : (
        <>
          <span className="text-destructive">Not uploaded, choose the file again</span>
          <FilePicker label={`Choose ${file.name} again`} accept="" onFiles={chosenAgain} />
          {refused && (
            <span role="alert" className="text-destructive">
              {refused}
            </span>
          )}
        </>
      )}
      {onDelete && !isSending(file.id) && (
        <Button type="button" variant="ghost" size="sm" aria-label={`Delete ${file.name}`} onClick={onDelete}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
