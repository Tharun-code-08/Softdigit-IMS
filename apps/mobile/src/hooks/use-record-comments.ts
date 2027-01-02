import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { chooseAction, confirmAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { commentCreate, commentList, type CommentAnswer } from '@/contracts/comment';
import { useCommentFiles } from '@/hooks/use-comment-files';
import { useCreateForm } from '@/hooks/use-create-form';
import { useInFront } from '@/hooks/use-in-front';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { answerOf, checked } from '@/lib/answer-check';
import { ownerOf } from '@/lib/auth/session-rules';
import { CommentOutbox, type UploadEnd } from '@/lib/comment-outbox';
import {
  chosenAs, commentProblems, commentRequest, commentsPath, dataQuestion, emptyComment, filePath, isEmptyComment, isUnsure, isWhole, restoredComment, standOf, toComment, toFile, uploadProblem, withComment, withFile,
  type CommentFile, type CommentForm, type CommentRequest, type RecordComment,
} from '@/lib/comments';
import { unwrapData } from '@/lib/envelope';
import { describeError, NotSentError } from '@/lib/errors';
import { COMMENT_FILE, COMMENT_FOLDERS, nextName } from '@/lib/files/file-kinds';
import { dropPicked, formWith, pickPdf, pickPhoto, UPLOAD_MS, type Picked, type PickedFile } from '@/lib/files/pick-file';
import type { RecordRef } from '@/lib/kit/record-kind';
import { rereadRecord } from '@/lib/kit/reread';
import { isOnline, isOnMobileData } from '@/lib/network';
import { queryClient } from '@/lib/query-client';
import { commentKeys } from '@/lib/query-keys';
import { newSaveKey } from '@/lib/save-key';
import { NOT_SENT_OFFLINE } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

/** The comments and files of one record: read, written, and sent in two steps, as the files follow a comment that is saved. The server takes no comment twice (`key`), and no file. */

/** One for all pages: files go on when a page is left. */
const outbox = new CommentOutbox(dropPicked);
/** Whether a picked file is still needed: then the folders with the picked files are not to be emptied. */
export const holdsPickedFiles = (): boolean => !outbox.isEmpty();
let owner = ownerOf(useAuthStore.getState().user);
useAuthStore.subscribe(({ user }) => {
  const now = ownerOf(user);
  if (now === owner) return;
  owner = now;
  outbox.clear();
});

const keyOf = ({ kind, id }: RecordRef) => commentKeys.of(kind, id);
const placeOf = ({ kind, id }: RecordRef): string => `${kind}:${id}`;

async function readThread(record: RecordRef): Promise<RecordComment[]> {
  const { data } = await api.get(commentsPath(record));
  checked(commentList, data);
  const rows = unwrapData<unknown>(data);
  return Array.isArray(rows) ? rows.map((raw) => toComment(raw as CommentAnswer)) : [];
}
/** Null: the record is gone. */
const rereadThread = (record: RecordRef): Promise<RecordComment[] | null> => rereadRecord(queryClient, keyOf(record), () => readThread(record));
const readAgain = (record: RecordRef): void => void queryClient.invalidateQueries({ queryKey: keyOf(record), exact: true });
/** Puts what the server has just answered into the thread. A reading on its way can be from before it, and is left out. */
async function change(record: RecordRef, make: (thread: RecordComment[]) => RecordComment[]): Promise<void> {
  const queryKey = keyOf(record);
  await queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.setQueryData<RecordComment[]>(queryKey, (thread) => (thread ? make(thread) : undefined));
}

/** The key stands in the body: the server keeps it with the comment, and answers a repeat with the first one. */
export const postComment = async (record: RecordRef, request: CommentRequest, key: string): Promise<RecordComment> =>
  toComment(answerOf(commentCreate, (await api.post(commentsPath(record), { key, ...request })).data));

async function uploadFile(record: RecordRef, commentId: string, file: CommentFile, picked: PickedFile): Promise<UploadEnd> {
  const whose = owner;
  const body = await formWith(picked).catch(() => null);
  // Never under the name of whoever came meanwhile.
  if (owner !== whose) return { end: 'gone' };
  if (!body) return { end: 'lost' };
  try {
    if (!isOnline()) throw new NotSentError(NOT_SENT_OFFLINE);
    const { data } = await api.post(filePath(record, commentId, file.id), body, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: UPLOAD_MS });
    const sent = toFile(unwrapData<Partial<CommentFile>>(data));
    await change(record, (thread) => withFile(thread, commentId, { ...file, state: 'READY', size: sent.size ?? file.size, preview: sent.preview }));
    return { end: 'ready' };
  } catch (error) {
    // Somebody else is here by now: nothing is asked or said about it.
    if (owner !== whose) return { end: 'gone' };
    const refusal = describeError(error, 'Could not upload the file.');
    if (isUnsure(refusal)) {
      const thread = await rereadThread(record).catch(() => undefined);
      const stand = thread === undefined ? 'pending' : standOf(thread ?? [], commentId, file.id);
      if (stand === 'ready') return { end: 'ready' };
      if (stand === 'gone') {
        showToast(`${file.name} was deleted meanwhile.`, 'info', 4000);
        return { end: 'gone' };
      }
    }
    return { end: 'failed', problem: uploadProblem(refusal) };
  }
}

/** Sends the files of a comment that the phone still has, one at a time, and answers how many have not arrived. */
async function sendFiles(record: RecordRef, { id, files }: RecordComment): Promise<number> {
  const waiting = new Map(files.filter(({ key, state }) => state === 'PENDING' && outbox.isHeld(key)).map((file) => [file.key, file] as const));
  if (waiting.size === 0) return 0;
  const missing = await outbox.send(placeOf(record), [...waiting.keys()], async (key, picked): Promise<UploadEnd> => {
    const file = waiting.get(key);
    return file ? uploadFile(record, id, file, picked) : { end: 'gone' };
  });
  readAgain(record);
  return missing;
}

/**
 * After a comment was saved: it is put on the page, and its files go. Nobody waits for them, so the next comment can be written meanwhile. `made` is null when the save
 * was found by asking. Answers whether all of its files have arrived.
 */
export async function deliver(record: RecordRef, id: string, made: RecordComment | null, screenOpen: () => boolean): Promise<boolean> {
  const whose = owner;
  try {
    if (made) {
      await change(record, (thread) => withComment(thread, made));
      readAgain(record);
    }
    const comment = made ?? (await rereadThread(record))?.find((one) => one.id === id);
    if (!comment) return false;
    const missing = await sendFiles(record, comment);
    if (missing > 0) showToast(`${missing === 1 ? 'A file' : `${missing} files`} did not upload. ${screenOpen() ? 'Try again in the comment.' : 'Open the record again to send what is missing.'}`, 'error', 6000);
    return owner === whose && isWhole(queryClient.getQueryData<RecordComment[]>(keyOf(record)) ?? [], comment);
  } catch {
    // The thread could not be read. Once it is, the files stand there as not uploaded.
    return false;
  }
}

/** Asks before much goes over mobile data. */
export async function mayGoNow(sizes: readonly number[]): Promise<boolean> {
  const question = dataQuestion(sizes);
  return question === null || !(await isOnMobileData()) || confirmAction(question);
}

export const holdFile = (key: string, file: PickedFile): void => outbox.hold(key, file);
export const letGoOfFiles = (files: readonly { key: string }[]): void => outbox.letGo(files.map(({ key }) => key));

export type PickFrom = 'camera' | 'gallery' | 'pdf';
/** Picks one file, one at a time. What comes back after the page was left goes at once. */
export function usePickedFile() {
  const [isPicking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isBusy = useRef(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  async function pick(from: PickFrom, name: string): Promise<PickedFile | null> {
    if (isBusy.current) return null;
    isBusy.current = true;
    Keyboard.dismiss();
    setPicking(true);
    setProblem(null);
    let picked: Picked;
    try {
      picked = from === 'pdf' ? await pickPdf({ rule: COMMENT_FILE, name, into: COMMENT_FOLDERS.picked }) : await pickPhoto(from, { rule: COMMENT_FILE, name });
    } catch {
      picked = { problem: 'The file could not be opened. Choose it again.' };
    }
    isBusy.current = false;
    if (!isHere.current) {
      if (picked && 'file' in picked) dropPicked(picked.file);
      return null;
    }
    setPicking(false);
    if (!picked) return null;
    if ('problem' in picked) {
      setProblem(picked.problem);
      return null;
    }
    return picked.file;
  }
  return { pick, isPicking, problem };
}

/**
 * Everything that the comments of a record need (components/CommentsPanel). It stands in the page, and not inside a window: that is put away while the app is locked, and taking
 * a photo can take longer than that.
 */
export function useRecordComments(record: RecordRef, { isGoing = false }: { isGoing?: boolean } = {}) {
  const me = useAuthStore((s) => s.user?.id);
  const isReadOnly = useReadOnlyPlan();
  const screenOpen = useScreenOpen();
  const queryKey = keyOf(record);
  const query = useQuery({ queryKey, queryFn: () => readThread(record), subscribed: useInFront(queryKey) });
  const { held, uploads, progress } = useSyncExternalStore(outbox.subscribe, outbox.getState);
  const picker = usePickedFile();
  /** Why something was not opened or deleted. It stands beside the thread, as a message of the app would lie below a window. */
  const [notice, setNotice] = useState<string | null>(null);
  const files = useCommentFiles(record, { say: setNotice, onGone: () => readAgain(record) });

  const form = useCreateForm<CommentForm, CommentRequest, RecordComment>({
    form: `comment:${placeOf(record)}`,
    start: emptyComment,
    isEmpty: isEmptyComment,
    // There is no box once the plan has ended, and nobody is asked about what they cannot see. The draft waits on the phone.
    keepsDraft: !isReadOnly,
    asksToLeave: !isGoing,
    restore: (kept, start) => restoredComment(start, kept, outbox.isHeld),
    send: (request, key) => postComment(record, request, key),
    what: 'comment',
    saved: () => 'Comment posted',
    onSaved: (id, made) => {
      void deliver(record, id, made, screenOpen);
    },
    onDiscard: (given) => letGoOfFiles(given.files),
  });

  async function attach(from: PickFrom): Promise<void> {
    const names = form.values.files.map(({ name }) => name);
    const file = await picker.pick(from, nextName(from === 'pdf' ? 'document' : 'photo', names));
    if (!file) return;
    const key = newSaveKey();
    holdFile(key, file);
    form.set((now) => ({ files: [...now.files, { key, name: file.name, size: file.size }], lost: [] }));
  }
  function takeOut(key: string): void {
    form.set((now) => ({ files: now.files.filter((file) => file.key !== key) }));
    letGoOfFiles([{ key }]);
  }

  /** The question about mobile data is open. */
  const isAsking = useRef(false);
  async function whenSure(sizes: readonly number[], go: () => unknown): Promise<void> {
    if (isAsking.current) return;
    isAsking.current = true;
    try {
      if (!(await mayGoNow(sizes))) return;
    } finally {
      isAsking.current = false;
    }
    await go();
  }
  async function post(): Promise<void> {
    if (form.locked) return;
    Keyboard.dismiss();
    const problems = commentProblems(form.values);
    await whenSure(form.values.files.map(({ size }) => size), () => {
      // A new key each time: under the one before the server would answer with what was sent then, whatever stands here now.
      form.save.adoptKey(newSaveKey());
      return form.submit(commentRequest(form.values), problems);
    });
  }

  async function sendAgain(comment: RecordComment, file: CommentFile): Promise<void> {
    Keyboard.dismiss();
    await whenSure([outbox.getState().held.get(file.key)?.size ?? 0], () => sendFiles(record, { ...comment, files: [file] }));
  }
  /** For a file that the phone does not have any more: it takes the place that the comment has kept for it. */
  async function chooseAgain(comment: RecordComment, file: CommentFile): Promise<void> {
    Keyboard.dismiss();
    const from = chosenAs(file.name) === 'pdf' ? 'pdf' : await chooseAction({
      title: `Choose ${file.name} again`, icon: 'image-outline', choices: [{ value: 'camera', label: 'Take photo' }, { value: 'gallery', label: 'From gallery' }, { value: 'none', label: 'Cancel' }],
    });
    if (from !== 'camera' && from !== 'gallery' && from !== 'pdf') return;
    const picked = await picker.pick(from, file.name.replace(/\.[^.]*$/, ''));
    if (!picked) return;
    holdFile(file.key, picked);
    await sendAgain(comment, file);
  }

  const [isDeleting, setDeleting] = useState(false);
  /** Takes out a comment with its files, or one of its files. One that is gone already is as good as deleted. */
  async function remove(comment: RecordComment, file?: CommentFile): Promise<void> {
    Keyboard.dismiss();
    const question = file
      ? { title: `Delete ${file.name}?`, message: file.state === 'READY' ? 'The file cannot be opened after this.' : 'It is not uploaded yet.' }
      : { title: 'Delete this comment?', message: comment.files.length > 0 ? 'Its files are deleted with it.' : undefined };
    if (isDeleting || !(await confirmAction({ ...question, confirmLabel: 'Delete', tone: 'danger', icon: 'trash-outline' }))) return;
    setDeleting(true);
    setNotice(null);
    try {
      if (!isOnline()) throw new NotSentError(NOT_SENT_OFFLINE);
      await api.delete(file ? filePath(record, comment.id, file.id) : `${commentsPath(record)}/${comment.id}`);
      letGoOfFiles(file ? [file] : comment.files);
    } catch (error) {
      const { status, message } = describeError(error);
      if (status !== 404) setNotice(`Could not delete it. ${message}`);
    } finally {
      setDeleting(false);
      // Also after a lost answer: the thread says what became of it.
      readAgain(record);
    }
  }

  const { status } = describeError(query.error);
  return {
    record,
    query,
    thread: query.data ?? [],
    /** The server shows them to nobody who may not see them here. The page itself says so when the record is gone. */
    isHidden: query.data === undefined && query.isError && (status === 403 || status === 404),
    isReadOnly,
    isMine: (comment: RecordComment) => comment.author.id === me,
    form,
    attach,
    takeOut,
    isPicking: picker.isPicking,
    problem: picker.problem,
    post,
    held,
    uploads,
    progress: progress.get(placeOf(record)) ?? null,
    sendAgain,
    chooseAgain,
    remove,
    isDeleting,
    notice,
    files,
  };
}
export type RecordComments = ReturnType<typeof useRecordComments>;
