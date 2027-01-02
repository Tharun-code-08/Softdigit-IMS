import { useCallback, useEffect } from 'react';
import { useFocusEffect } from 'expo-router';
import { useAddNumberPrompt } from '@/hooks/use-add-number-prompt';
import { useAppLockNotices } from '@/hooks/use-app-lock-notices';
import { useNoteDocumentsNews } from '@/hooks/use-documents-news';
import { useKeptShop } from '@/hooks/use-kept-shop';
import { useNotificationListener, useNotificationSetup } from '@/hooks/use-notifications';
import { holdsPickedFiles } from '@/hooks/use-record-comments';
import { useRestoreKey } from '@/hooks/use-restore-key';
import { useRefusalNews, useSendWaiting } from '@/hooks/use-waiting-work';
import { useKeepWorkCopy } from '@/hooks/use-work-copy';
import { COMMENT_FOLDERS } from '@/lib/files/file-kinds';
import { removeFiles } from '@/lib/files/share-file';
import { removePickedCopies } from '@/lib/hr/pick-file';
import { removeHrFiles } from '@/lib/hr/share-file';
import { tidyPapers } from '@/lib/send-papers';
import { useArrivalStore } from '@/store/arrivalStore';

/** What runs while somebody is signed in, whatever page is open. One line for each job; what it does stands in its own file. */
export function useSignedInJobs(): void {
  useNoFilesLeft();
  useNotificationSetup();
  useNotificationListener();
  useAppLockNotices();
  useAddNumberPrompt();
  useKeptShop();
  useSendWaiting();
  useRefusalNews();
  useKeepWorkCopy();
  useRestoreKey();
  useNoteDocumentsNews();
  useTellIn();
}

/** The same for somebody who works only for HR: no stock, nothing to send later, and no number to sign in with. */
export function useHrAloneJobs(): void {
  useNoFilesLeft();
  useNotificationSetup();
  useNotificationListener();
  useAppLockNotices();
}

/** A file of HR or of a comment that was shared, or one that was picked, just before the app was closed is still there, as only the app can take it away. */
function useNoFilesLeft(): void {
  useEffect(() => {
    removeHrFiles();
    removeFiles(COMMENT_FOLDERS.opened);
    void tidyPapers();
    // The pages can also be drawn anew while the app goes on, such as after a fault in one of them. Files of comments are on their way then.
    if (holdsPickedFiles()) return;
    removePickedCopies();
    removeFiles(COMMENT_FOLDERS.picked);
  }, []);
}

/** What was shared with the app waits until these pages are in front (components/ArrivalGuard): an invitation or "Confirm it's you" comes first. */
function useTellIn(): void {
  useFocusEffect(
    useCallback(() => {
      const { setIn } = useArrivalStore.getState();
      setIn(true);
      return () => setIn(false);
    }, []),
  );
}
