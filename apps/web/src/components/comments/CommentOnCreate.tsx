import { CommentDraft } from '@/components/comments/CommentDraft';
import type { useCommentOnCreate } from '@/hooks/use-comment-on-create';

/** The comment box of a form that makes a record. */
export function CommentOnCreate({ comment }: { comment: ReturnType<typeof useCommentOnCreate> }) {
  return (
    <section aria-label="Comments and files" className="space-y-2">
      <h3 className="text-sm font-semibold">Comments and files</h3>
      <p className="text-xs text-muted-foreground">Only your team sees these. They are not printed.</p>
      <CommentDraft value={comment.draft} onChange={comment.setDraft} disabled={comment.sending} />
      {comment.progress && (
        <p role="status" className="text-sm text-muted-foreground">
          {comment.progress}
        </p>
      )}
    </section>
  );
}
