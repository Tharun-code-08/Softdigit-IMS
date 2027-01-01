import { useQueryClient } from '@tanstack/react-query';
import { Item, NotUpToDate, Section, Words } from '@/components/kit/Parts';
import { TextField } from '@/components/kit/Fields';
import { SaveFooter } from '@/components/SaveFooter';
import { Button, Muted } from '@/components/ui';
import { sendApprovalComment, useApprovalComments } from '@/hooks/use-approvals';
import { useCreateForm } from '@/hooks/use-create-form';
import { commentProblem } from '@/lib/approval-rules';
import { describeError } from '@/lib/errors';
import { stampText } from '@/lib/kit/clock';
import { approvalKeys } from '@/lib/query-keys';

type CommentForm = { comment: string };

/** What was said about a request, and a line to add to it. A comment that is not sent yet is kept on the phone. */
export function ApprovalComments({ approvalId, isReadOnly }: { approvalId: string; isReadOnly: boolean }) {
  const query = useApprovalComments(approvalId);
  const comments = query.data ?? [];
  return (
    <Section title="Comments">
      <NotUpToDate query={query} />
      {query.data === undefined && query.isError ? (
        <>
          <Words tone="muted">{`Could not load the comments. ${describeError(query.error).message}`}</Words>
          <Button label="Try again" variant="secondary" size="sm" fullWidth={false} onPress={() => void query.refetch()} />
        </>
      ) : comments.length === 0 ? <Muted>{query.data === undefined ? 'Loading…' : 'No comments yet.'}</Muted> : null}
      {comments.map(({ id, user, comment, createdAt }, index) => (
        <Item key={id} first={index === 0}>
          <Words tone="muted">{`${user?.name ?? 'Someone'} · ${stampText(createdAt)}`}</Words>
          <Words>{comment}</Words>
        </Item>
      ))}
      {isReadOnly ? null : <NewComment approvalId={approvalId} />}
    </Section>
  );
}

function NewComment({ approvalId }: { approvalId: string }) {
  const queryClient = useQueryClient();
  const form = useCreateForm<CommentForm, CommentForm, void>({
    form: `approval-comment:${approvalId}`,
    start: () => ({ comment: '' }),
    isEmpty: ({ comment }) => comment.trim() === '',
    send: ({ comment }, key) => sendApprovalComment(approvalId, comment, key),
    // An earlier version of the app kept the request alone.
    shownFrom: (request) => request,
    what: 'comment',
    saved: () => 'Comment added',
    onSaved: () => queryClient.invalidateQueries({ queryKey: approvalKeys.comments(approvalId) }),
  });

  function add() {
    const comment = form.values.comment.trim();
    const problem = commentProblem(comment);
    void form.submit({ comment }, problem ? { comment: problem } : {});
  }

  return (
    <>
      <TextField placeholder="Add a comment" accessibilityLabel="Add a comment" {...form.field('comment')} multiline />
      <SaveFooter {...form.foot} label="Add comment" onSave={add} />
    </>
  );
}
