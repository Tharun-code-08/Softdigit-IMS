import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { recordCommentsApi, type RecordKind } from '@/api/record-comments';
import { isSending, postComment, uploadCommentFile, uploadingLabel, type CommentDraftValue } from '@/lib/comment-outbox';

export const recordCommentsKey = (kind: RecordKind, recordId: string) => ['record-comments', kind, recordId] as const;

export function useRecordComments(kind: RecordKind, recordId: string) {
  return useQuery({
    queryKey: recordCommentsKey(kind, recordId),
    queryFn: () => recordCommentsApi.list(kind, recordId),
    // Files sent by the form that made the record may still be on their way.
    refetchInterval: (query) => (query.state.data?.some((row) => row.files.some((file) => isSending(file.id))) ? 2000 : false),
  });
}

/** Colleagues who can be named here. Leads and deals have that; nothing else asks for it. */
export function useCommentPeople(kind: RecordKind, recordId: string) {
  const enabled = kind === 'crm/leads' || kind === 'crm/deals';
  return useQuery({ queryKey: [...recordCommentsKey(kind, recordId), 'people'], queryFn: () => recordCommentsApi.people(kind, recordId), enabled, staleTime: 60_000 }).data;
}

export function useRecordCommentActions(kind: RecordKind, recordId: string) {
  const client = useQueryClient();
  const onSettled = () => client.invalidateQueries({ queryKey: recordCommentsKey(kind, recordId) });
  const [progress, setProgress] = useState('');
  const post = useMutation({
    mutationFn: (draft: CommentDraftValue) =>
      postComment(kind, recordId, draft, (position, total) => setProgress(uploadingLabel(position, total))),
    onSettled: () => {
      setProgress('');
      return onSettled();
    },
  });
  const retry = useMutation({
    mutationFn: ({ commentId, fileId, file }: { commentId: string; fileId: string; file: File }) =>
      uploadCommentFile(kind, recordId, commentId, fileId, file),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: ({ commentId, fileId }: { commentId: string; fileId?: string }) =>
      fileId ? recordCommentsApi.removeFile(kind, recordId, commentId, fileId) : recordCommentsApi.remove(kind, recordId, commentId),
    onSettled,
  });
  return { post, retry, remove, progress };
}
