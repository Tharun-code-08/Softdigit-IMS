import type { CommentAnswer } from '@/contracts/comment';
import type { FieldErrors, Refusal } from '@/lib/errors';
import { formatSize, isPicture, type AppFile } from '@/lib/files/file-kinds';
import { stampText } from '@/lib/kit/clock';
import { restoredValues } from '@/lib/kit/form-values';
import { RECORD_KINDS, type RecordKind, type RecordRef } from '@/lib/kit/record-kind';

/** What the team writes to each other about a record, and the files with it. Pure rules, tested in comments.test.ts; hooks/use-record-comments reads and sends. */

export type CommentFile = {
  id: string;
  /** Made by whoever attached it: it says which picked file this is. */
  key: string;
  name: string;
  size: number | null;
  /** PENDING: the comment names it, and it has not arrived yet. */
  state: 'PENDING' | 'READY';
  /** What the server found in it. Null: anything else, which is only handed on. */
  preview: 'image' | 'pdf' | null;
};
export type RecordComment = {
  id: string;
  /** APPROVAL: written on the approval of the record, and changed only there. */
  source: 'RECORD' | 'APPROVAL';
  author: { id: string; name: string };
  body: string | null;
  createdAt: string;
  deleted: { at: string; byName: string } | null;
  canDelete: boolean;
  files: CommentFile[];
};

type FileAnswer = NonNullable<CommentAnswer['files']>[number];
export const toFile = ({ id = '', key = '', name = 'file', size = null, state, preview }: Partial<FileAnswer>): CommentFile => ({
  id, key, name, size, state: state === 'READY' ? 'READY' : 'PENDING', preview: preview === 'image' || preview === 'pdf' ? preview : null,
});
export const toComment = ({ id = '', source, author, body = null, createdAt = '', deleted = null, canDelete = false, files = [] }: CommentAnswer): RecordComment => ({
  id, source: source === 'APPROVAL' ? 'APPROVAL' : 'RECORD', author: author ?? { id: '', name: 'Someone' }, body, createdAt, deleted, canDelete, files: files.map(toFile),
});

/** Where the comments of a kind stand on the server, and since when. Null: it has none. */
export const commentsOf = (kind: RecordKind): { path: string; needs?: string } | null => RECORD_KINDS[kind].comments;
export const commentsPath = ({ kind, id }: RecordRef): string => `${commentsOf(kind)?.path ?? ''}/${id}/comments`;
export const filePath = (record: RecordRef, commentId: string, fileId: string): string => `${commentsPath(record)}/${commentId}/files/${fileId}`;

// What is written

/** As much as the server takes. */
export const MOST_FILES = 10;
export const MOST_LETTERS = 2000;

/** A file that was picked. Its content does not stand in the form, which is kept on the phone as text: lib/comment-outbox has it under its key. */
export type Attached = { key: string; name: string; size: number };
/** `lost`: the names of the files that the phone does not have any more. */
export type CommentForm = { body: string; files: Attached[]; lost: string[] };
export type CommentRequest = { body?: string; files: Attached[] };

export const emptyComment = (): CommentForm => ({ body: '', files: [], lost: [] });
export const isEmptyComment = ({ body, files }: CommentForm): boolean => body.trim() === '' && files.length === 0;
export const commentProblems = (form: CommentForm): FieldErrors => (isEmptyComment(form) ? { body: 'Write something or attach a file.' } : {});
export function commentRequest({ body, files }: Pick<CommentForm, 'body' | 'files'>): CommentRequest {
  const text = body.trim();
  return { ...(text ? { body: text } : {}), files: files.map(({ key, name, size }) => ({ key, name, size })) };
}
/** A comment as it was kept. Once the app was closed its picked files are gone, and the form asks for them again. */
export function restoredComment(start: CommentForm, kept: unknown, isHeld: (key: string) => boolean): CommentForm {
  const { body, files, lost } = restoredValues(start, kept);
  return { body, files: files.filter(({ key }) => isHeld(key)), lost: [...lost, ...files.filter(({ key }) => !isHeld(key)).map(({ name }) => name)] };
}

const MUCH = 5 * 1024 * 1024;
/** What is asked before so much goes over mobile data, or null. */
export function dataQuestion(sizes: readonly number[]) {
  const all = sizes.reduce((sum, size) => sum + size, 0);
  return all > MUCH ? ({ title: `Send ${formatSize(all)} over mobile data?`, message: 'You can also send it later, on Wi-Fi.', confirmLabel: 'Send now', cancelLabel: 'Not now', icon: 'cellular-outline' } as const) : null;
}

// The thread

const SHOWN = 10;
/** The latest ones, in the order they were written. */
export const latestOf = (thread: readonly RecordComment[], isAll: boolean): readonly RecordComment[] => (isAll ? thread : thread.slice(-SHOWN));
export const hasEarlier = (thread: readonly RecordComment[]): boolean => thread.length > SHOWN;
export const countOf = (thread: readonly RecordComment[]): number => thread.filter(({ deleted }) => deleted === null).length;
export const deletedText = ({ at, byName }: { at: string; byName: string }): string => `Deleted by ${byName}, ${stampText(at)}`;

/** With this comment in it: in place of the one it was, or at the end. */
export function withComment(thread: readonly RecordComment[], comment: RecordComment): RecordComment[] {
  return thread.some(({ id }) => id === comment.id) ? thread.map((one) => (one.id === comment.id ? comment : one)) : [...thread, comment];
}
export const withFile = (thread: readonly RecordComment[], commentId: string, file: CommentFile): RecordComment[] =>
  thread.map((one) => (one.id === commentId ? { ...one, files: one.files.map((other) => (other.id === file.id ? file : other)) } : one));
/** What became of a file by what the server says now: `gone` when it or its comment was deleted. */
export function standOf(thread: readonly RecordComment[], commentId: string, fileId: string): 'ready' | 'pending' | 'gone' {
  const file = thread.find(({ id }) => id === commentId)?.files.find(({ id }) => id === fileId);
  if (!file) return 'gone';
  return file.state === 'READY' ? 'ready' : 'pending';
}
/** Every file that the comment was sent with is there, as far as the thread says. */
export const isWhole = (thread: readonly RecordComment[], { id, files }: Pick<RecordComment, 'id' | 'files'>): boolean => files.every((file) => standOf(thread, id, file.id) === 'ready');

// Its files

/** How a file is opened. What the server has not looked into, such as a list from Excel, is only handed on. */
const WAYS = { image: 'Open', pdf: 'Open', other: 'Share or save' } as const;
export const wayOf = ({ preview }: CommentFile): string => WAYS[preview ?? 'other'];
/** The file with the kind that the server has found in it: its name can say something else, or nothing. */
export function openedAs({ preview }: CommentFile, made: AppFile): AppFile {
  // JPEG and PNG are known by their names, so what is left is the third kind of picture that the server shows.
  if (preview === 'image') return isPicture(made) ? made : { ...made, mimeType: 'image/webp' };
  if (preview === 'pdf') return { ...made, mimeType: 'application/pdf', name: /\.pdf$/i.test(made.name) ? made.name : `${made.name}.pdf` };
  // Called a picture or a PDF, and the server has found neither in it: no app is to be told that it is one.
  return isPicture(made) || made.mimeType === 'application/pdf' ? { ...made, mimeType: 'application/octet-stream' } : made;
}

/** What can be picked in place of a file that the phone does not have any more. This app attaches photos and PDFs only. */
export function chosenAs(name: string): 'photo' | 'pdf' | null {
  if (/\.pdf$/i.test(name)) return 'pdf';
  return /\.(?:jpe?g|png)$/i.test(name) ? 'photo' : null;
}

/** How a picked file stands that is on its way (lib/comment-outbox). */
export type OnItsWay = { state: 'waiting' | 'sending' | 'failed'; problem: string | null };
/** What is said of a file that has not arrived, and what its author can do. `isHeld`: the phone still has it. */
export function pendingOf(name: string, { isMine, upload, isHeld }: { isMine: boolean; upload?: OnItsWay; isHeld: boolean }): { text: string; isWrong: boolean; does: 'again' | 'choose' | null } {
  if (upload?.state === 'sending') return { text: 'Uploading…', isWrong: false, does: null };
  if (upload?.state === 'waiting') return { text: 'Waiting to upload', isWrong: false, does: null };
  if (!isMine) return { text: 'Not uploaded yet', isWrong: false, does: null };
  if (isHeld) return { text: upload?.problem ? `Not uploaded. ${upload.problem}` : 'Not uploaded yet', isWrong: true, does: 'again' };
  return chosenAs(name) ? { text: 'Not uploaded, choose the file again', isWrong: true, does: 'choose' } : { text: 'Not uploaded. Choose the file again on the website.', isWrong: true, does: null };
}

/** Why a file did not arrive, for the line of the file. */
export function uploadProblem({ code, message, reference }: Refusal): string {
  if (code === 'TENANT_QUOTA_EXCEEDED') return 'Your workspace’s storage is full.';
  // The storage is not set up: nothing that support has to look for.
  return code === 'ATTACHMENTS_NOT_SET_UP' && reference ? message.replace(` Reference: ${reference}`, '') : message;
}
/** No answer, a fault, or it is not there: then only the thread says what became of it. */
export const isUnsure = ({ status, code, noAnswer }: Refusal): boolean => noAnswer || status === 404 || (status !== undefined && status >= 500 && code !== 'ATTACHMENTS_NOT_SET_UP');

// The paper of a supplier bill

/** The comment that carries it. So it needs no second place for files, and the website shows it too. */
export const PAPER_BILL = 'Paper bill';
/** The newest photo of the paper, rather one that has arrived. */
export function paperBillOf(thread: readonly RecordComment[]): { comment: RecordComment; file: CommentFile } | null {
  const papers = thread.filter(({ source, body, deleted }) => source === 'RECORD' && deleted === null && body === PAPER_BILL).flatMap((comment) => comment.files.map((file) => ({ comment, file })));
  return papers.filter(({ file }) => file.state === 'READY').pop() ?? papers.pop() ?? null;
}
