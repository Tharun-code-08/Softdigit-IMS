import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, StyleSheet, View } from 'react-native';
import { FileLine, PickButtons, PickedLine } from '@/components/CommentFiles';
import { BroughtBack } from '@/components/kit/BroughtBack';
import { TextField } from '@/components/kit/Fields';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, NotUpToDate, Section, Words } from '@/components/kit/Parts';
import { Sheet } from '@/components/kit/Sheet';
import { PaperBill } from '@/components/PaperBill';
import { PictureSheet } from '@/components/PictureSheet';
import { SaveFooter } from '@/components/SaveFooter';
import { Button, IconButton } from '@/components/ui';
import { useRecordComments, type RecordComments as Comments } from '@/hooks/use-record-comments';
import { useServerCan } from '@/hooks/use-server-can';
import { commentsOf, countOf, deletedText, hasEarlier, latestOf, MOST_FILES, MOST_LETTERS, type RecordComment } from '@/lib/comments';
import { describeError } from '@/lib/errors';
import { stampText } from '@/lib/kit/clock';
import type { RecordRef } from '@/lib/kit/record-kind';

const TITLE = 'Comments and files';
/** Hears whether somebody is writing, with the keyboard open. */
type OnWriting = (isWriting: boolean) => void;

/** The last card on the page of a record. `RecordPage` draws it, for each kind that has comments on this server. */
type OnPageProps = { record: RecordRef; onWriting?: OnWriting; /** The record is being deleted: nobody is asked about a comment on it. */ isGoing?: boolean };
export function RecordComments({ record, onWriting, isGoing }: OnPageProps) {
  const at = commentsOf(record.kind);
  const isKnown = useServerCan(at?.needs ?? '');
  if (!at || (at.needs && !isKnown)) return null;
  // What is written about one record never shows on the next.
  return <OnPage key={`${record.kind}:${record.id}`} record={record} onWriting={onWriting} isGoing={isGoing} />;
}

function OnPage({ record, onWriting, isGoing }: OnPageProps) {
  const comments = useRecordComments(record, { isGoing });
  if (comments.isHidden) return null;
  return (
    <>
      {record.kind === 'supplier-bill' ? <PaperBill comments={comments} /> : null}
      <Section title={TITLE}>
        <ThreadAndBox comments={comments} onWriting={onWriting} />
      </Section>
      <OpenPicture comments={comments} />
    </>
  );
}

/** The same behind one row, for a page that is a long list, such as the review of a stock count. What is typed stays in the page when the window closes. */
export function CommentsRow({ record, about }: { record: RecordRef; /** The name of the record, below the title of the window. */ about: string }) {
  const comments = useRecordComments(record);
  const [isOpen, setOpen] = useState(false);
  const { isHidden, query, thread, form } = comments;
  if (isHidden) return null;
  return (
    <>
      <OpenCard
        title={query.data ? `${TITLE} (${countOf(thread)})` : TITLE}
        about={form.isTyped || form.save.unknown ? 'You have written one that is not posted yet.' : undefined}
        hint="Opens the comments"
        onPress={() => {
          setOpen(true);
          // The page around it reads only its own record when somebody pulls.
          void query.refetch();
        }}
      />
      {isOpen ? (
        <Sheet title={TITLE} subtitle={about} onClose={() => setOpen(false)} footer={<Button label="Close" size="sm" variant="secondary" onPress={() => setOpen(false)} />}>
          <ThreadAndBox comments={comments} />
          <OpenPicture comments={comments} />
        </Sheet>
      ) : null}
    </>
  );
}

function OpenPicture({ comments: { files } }: { comments: Comments }) {
  return files.picture ? <PictureSheet title={files.picture.title} file={files.picture.file} onClose={files.closePicture} /> : null;
}

function ThreadAndBox({ comments, onWriting }: { comments: Comments; onWriting?: OnWriting }) {
  const { query, thread, isReadOnly, progress, notice } = comments;
  const [isAll, setAll] = useState(false);
  return (
    <>
      <NotUpToDate query={query} />
      {query.data === undefined && query.isError ? (
        <>
          <Words tone="muted">{`Could not load the comments. ${describeError(query.error).message}`}</Words>
          <Button label="Try again" variant="secondary" size="sm" fullWidth={false} onPress={() => void query.refetch()} />
        </>
      ) : thread.length === 0 ? <Words tone="muted">{query.data === undefined ? 'Loading comments…' : 'No comments yet.'}</Words> : null}
      {hasEarlier(thread) ? <Button label={isAll ? 'Show the latest only' : `Show all ${thread.length}`} variant="ghost" size="sm" onPress={() => setAll(!isAll)} /> : null}
      {latestOf(thread, isAll).map((comment, index) => <Item key={comment.id} first={index === 0}><OneComment comments={comments} comment={comment} /></Item>)}
      {notice ? <View accessibilityRole="alert"><Words>{notice}</Words></View> : null}
      {progress ? <View accessibilityLiveRegion="polite"><Words tone="muted">{`Uploading ${Math.max(1, progress.position)} of ${progress.total}…`}</Words></View> : null}
      {isReadOnly ? null : <Box comments={comments} onWriting={onWriting} />}
    </>
  );
}

function OneComment({ comments, comment }: { comments: Comments; comment: RecordComment }) {
  const { source, author, createdAt, body, deleted, canDelete, files } = comment;
  const { isReadOnly, isDeleting, uploads, remove } = comments;
  const isGoing = files.some(({ key }) => ['waiting', 'sending'].includes(uploads.get(key)?.state ?? ''));
  return (
    <>
      <View style={styles.head}>
        <View style={styles.who}>
          <Words tone="strong">{author.name}</Words>
          <Words tone="muted">{[stampText(createdAt), source === 'APPROVAL' ? 'On the approval' : null].filter(Boolean).join(' · ')}</Words>
        </View>
        {canDelete && !isReadOnly && !isDeleting && !isGoing ? <IconButton icon="trash-outline" variant="plain" accessibilityLabel={`Delete the comment of ${author.name}`} onPress={() => void remove(comment)} /> : null}
      </View>
      {deleted ? <Words tone="muted">{deletedText(deleted)}</Words> : body ? <Words>{body}</Words> : null}
      {files.map((file) => <FileLine key={file.id} comments={comments} comment={comment} file={file} />)}
    </>
  );
}

/** What is written now. It stays on the phone as every form does. The button comes with the first letter or file, so that the page keeps one main action. */
function Box({ comments, onWriting }: { comments: Comments; onWriting?: OnWriting }) {
  const { form, attach, takeOut, post, isPicking, problem } = comments;
  const { files, lost } = form.values;
  const field = useWriting(onWriting);
  const { save } = form;
  return (
    <>
      {form.broughtBack ? <BroughtBack {...form.broughtBack} /> : null}
      <TextField placeholder="Write a comment" accessibilityLabel="Write a comment" hint="Only your team sees these. They are not printed." {...form.field('body')} {...field} maxLength={MOST_LETTERS} multiline />
      {files.map(({ key, name, size }) => <PickedLine key={key} name={name} size={size} disabled={form.locked} onTakeOut={() => takeOut(key)} />)}
      {lost.length > 0 && !form.locked ? <Words>{`Choose the files again: ${lost.join(', ')}.`}</Words> : null}
      {files.length < MOST_FILES ? <PickButtons disabled={form.locked || isPicking} onPick={(from) => void attach(from)} /> : <Words tone="muted">{`A comment takes up to ${MOST_FILES} files.`}</Words>}
      {problem ? <View accessibilityRole="alert"><Words>{problem}</Words></View> : null}
      {form.isTyped || form.sending || save.unknown || save.refusal ? <SaveFooter {...form.foot} label="Post comment" disabled={isPicking} onSave={() => void post()} /> : null}
    </>
  );
}

/** Whether somebody writes in this field. The phone closes the keyboard without leaving the field, so both are heard. */
function useWriting(onWriting: OnWriting | undefined) {
  const isIn = useRef(false);
  useEffect(() => {
    if (!onWriting) return;
    const show = Keyboard.addListener('keyboardDidShow', () => {
      if (isIn.current) onWriting(true);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => onWriting(false));
    // A window over the page, such as a question, takes the keyboard with it, and the page does not always hear of that.
    const covered = AppState.addEventListener('blur', () => onWriting(false));
    return () => {
      show.remove();
      hide.remove();
      covered.remove();
      onWriting(false);
    };
  }, [onWriting]);
  return {
    onFocus: () => {
      isIn.current = true;
      if (Keyboard.isVisible()) onWriting?.(true);
    },
    onBlur: () => {
      isIn.current = false;
      onWriting?.(false);
    },
  };
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center' },
  who: { flex: 1 },
});
