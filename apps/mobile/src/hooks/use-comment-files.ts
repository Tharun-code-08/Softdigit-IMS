import { useState } from 'react';
import { Keyboard } from 'react-native';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { ownerOf } from '@/lib/auth/session-rules';
import { filePath, openedAs, type CommentFile } from '@/lib/comments';
import { describeError } from '@/lib/errors';
import { fetchFile } from '@/lib/files/fetch-file';
import { COMMENT_FOLDERS, type AppFile } from '@/lib/files/file-kinds';
import { openFile, shareFile } from '@/lib/files/share-file';
import type { RecordRef } from '@/lib/kit/record-kind';
import { useAuthStore } from '@/store/authStore';
import { isLocked } from '@/store/lockStore';

const whoIsHere = () => ownerOf(useAuthStore.getState().user);

/** One for all pages: a second file would take the first away while another app reads it. */
let isOpening = false;

/**
 * Opens the files of comments, one at a time. A picture is shown out of the memory and never written to the phone (`picture`, for PictureSheet), a PDF opens in the app that
 * the phone has for it, and anything else goes to the phone's share sheet. `say` hears
 * why a file was not opened, and null once the next one is asked for. `onGone`: somebody has deleted it meanwhile.
 */
export function useCommentFiles(record: RecordRef, { say, onGone }: { say: (problem: string | null) => void; onGone: () => void }) {
  const screenOpen = useScreenOpen();
  const [opening, setOpening] = useState<string | null>(null);
  const [picture, setPicture] = useState<{ title: string; file: AppFile } | null>(null);

  async function open(commentId: string, file: CommentFile): Promise<void> {
    if (isOpening) return;
    isOpening = true;
    Keyboard.dismiss();
    setOpening(file.id);
    say(null);
    const whose = whoIsHere();
    try {
      const made = openedAs(file, await fetchFile({ path: filePath(record, commentId, file.id), name: file.name }));
      // It can take a while: nothing opens for somebody else, over another page, or while the app is locked.
      if (whoIsHere() !== whose || isLocked() || !screenOpen()) return;
      if (file.preview === 'image') setPicture({ title: file.name, file: made });
      else if (file.preview === 'pdf') await openFile(made, COMMENT_FOLDERS.opened);
      else await shareFile(made, COMMENT_FOLDERS.opened);
    } catch (error) {
      const { status, message } = describeError(error, 'Could not open the file.');
      if (status === 404) onGone();
      say(status === 404 ? `${file.name} is not there any more.` : message);
    } finally {
      isOpening = false;
      setOpening(null);
    }
  }
  return { open, opening, picture, closePicture: () => setPicture(null) };
}
