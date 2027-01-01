import { recordCommentsApi, type RecordComment, type RecordKind } from '@/api/record-comments';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAuthStore } from '@/store/authStore';

/**
 * What has been written or chosen but has not reached the server yet. Kept for as long as the page is open, so that
 * closing a dialog or a failed upload loses nothing.
 */

export type CommentDraftValue = { key: string; body: string; files: { key: string; file: File }[]; /** People named in the text, who are told. */ mentions?: { id: string; name: string }[] };
export type { RecordKind };

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_FILES = 10;
/** The server refuses these too; here the person hears it before sending. */
const REFUSED = new Set(
  ('exe msi msp bat cmd com scr pif scf ps1 psm1 vbs vbe js mjs jse wsf wsh wsc jnlp sh jar apk app dmg deb rpm dll sys lnk reg hta msc cpl ' +
    'html htm xhtml xht shtml mht mhtml svg svgz php py rb pl').split(' '),
);

export const newKey = () => crypto.randomUUID();
export const uploadingLabel = (position: number, total: number) => `Uploading ${position} of ${total}…`;
export const emptyDraft = (): CommentDraftValue => ({ key: newKey(), body: '', files: [] });
export const isEmptyDraft = (draft: CommentDraftValue) => !draft.body.trim() && !draft.files.length;

/** Why this file cannot be attached, or null. */
export function fileProblem(file: File): string | null {
  const name = file.name.toLowerCase().replace(/[.\s]+$/, '');
  const dot = name.lastIndexOf('.');
  if (dot >= 0 && REFUSED.has(name.slice(dot + 1))) return `${file.name} is a program or script and cannot be attached.`;
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > MAX_FILE_BYTES) return `${file.name} is larger than 15 MB.`;
  return null;
}

const failed = new Map<string, { file: File; reason: string }>();
const sending = new Set<string>();
const drafts = new Map<string, CommentDraftValue>();
let active = 0;

// Under the person and workspace, so that someone else signing in on the same page, or the same person in another
// workspace, does not see it.
const draftKey = (kind: RecordKind, recordId: string) => {
  const user = useAuthStore.getState().user;
  return `${user?.companyId ?? ''}:${user?.id ?? ''}:${kind}:${recordId}`;
};

export const failedFile = (fileId: string) => failed.get(fileId)?.file;
export const failedReason = (fileId: string) => failed.get(fileId)?.reason;
export const isSending = (fileId: string) => sending.has(fileId);
export const uploading = () => active;
export const keptDraft = (kind: RecordKind, recordId: string) => drafts.get(draftKey(kind, recordId));

export function keepDraft(kind: RecordKind, recordId: string, draft: CommentDraftValue) {
  if (isEmptyDraft(draft)) drafts.delete(draftKey(kind, recordId));
  else drafts.set(draftKey(kind, recordId), draft);
}

const askBeforeLeaving = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = '';
};

export async function uploadCommentFile(
  kind: RecordKind,
  recordId: string,
  commentId: string,
  fileId: string,
  file: File,
): Promise<boolean> {
  sending.add(fileId);
  if (active++ === 0) window.addEventListener('beforeunload', askBeforeLeaving);
  try {
    await recordCommentsApi.upload(kind, recordId, commentId, fileId, file);
    failed.delete(fileId);
    return true;
  } catch (error) {
    failed.set(fileId, { file, reason: getApiErrorMessage(error, 'Could not upload the file.') });
    return false;
  } finally {
    sending.delete(fileId);
    if (--active === 0) window.removeEventListener('beforeunload', askBeforeLeaving);
  }
}

/** The comment first, then its files one at a time. Never throws: the record it belongs to is already saved. */
export async function postComment(
  kind: RecordKind,
  recordId: string,
  draft: CommentDraftValue,
  /** Told before each file goes, so the person sees how far it is. */
  onFile?: (position: number, total: number) => void,
): Promise<{ sent: boolean; failed: number; error?: string }> {
  if (isEmptyDraft(draft)) return { sent: false, failed: 0 };
  let comment: RecordComment;
  try {
    // Whoever was named and then taken out of the text is not told.
    const named = (draft.mentions ?? []).filter((one) => draft.body.includes(`@${one.name}`)).map((one) => one.id);
    comment = await recordCommentsApi.add(kind, recordId, {
      key: draft.key,
      body: draft.body.trim(),
      files: draft.files.map(({ key, file }) => ({ key, name: file.name, size: file.size })),
      ...(named.length > 0 ? { mentions: [...new Set(named)] } : {}),
    });
  } catch (error) {
    keepDraft(kind, recordId, draft);
    return { sent: false, failed: 0, error: getApiErrorMessage(error, 'Could not post the comment.') };
  }
  drafts.delete(draftKey(kind, recordId));

  const files = draft.files.map(({ key, file }) => ({ file, id: comment.files.find((row) => row.key === key)?.id }));
  // All of them are on their way, also those still waiting their turn.
  for (const { id } of files) if (id) sending.add(id);
  let notSent = 0;
  for (const [index, { id, file }] of files.entries()) {
    onFile?.(index + 1, files.length);
    if (!id || !(await uploadCommentFile(kind, recordId, comment.id, id, file))) notSent += 1;
  }
  return { sent: true, failed: notSent };
}

/** For tests. */
export function clearOutbox() {
  failed.clear();
  sending.clear();
  drafts.clear();
  active = 0;
  window.removeEventListener('beforeunload', askBeforeLeaving);
}
