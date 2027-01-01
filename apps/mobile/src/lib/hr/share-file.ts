import { AppState } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { HR_FILES_FOLDER } from '@/lib/auth/sign-out-rules';
import { NotSentError } from '@/lib/errors';
import type { HrFile } from '@/lib/hr/file-kinds';
import { newSaveKey } from '@/lib/save-key';

/**
 * A file with HR data that the person asked to share or to open in another app. It is the only HR data that is ever on the
 * phone's disk, and only until that is done. Pages use hooks/use-hr-files, which looks first whether they still may.
 */

/** The app that was chosen can still be reading the file when the person is back here. */
const STAYS_MS = 60_000;

const remove = (folder: Directory) => {
  try {
    if (folder.exists) folder.delete();
  } catch {
    // In use: it goes the next time.
  }
};
const removeLater = (folder: Directory) => void setTimeout(() => remove(folder), STAYS_MS);

/** Takes away every file of HR that was made for sharing, such as one left behind when the app was closed. */
export const removeHrFiles = (): void => remove(new Directory(Paths.cache, HR_FILES_FOLDER));

/**
 * Writes the file, hands it on, and takes it away again at once when that failed. Each file has a folder of its own with a
 * new name: an app that was given an earlier file can never read a later one.
 */
async function handOn({ name, content }: HrFile, give: (file: File, folder: Directory) => Promise<void>): Promise<void> {
  removeHrFiles();
  const folder = new Directory(Paths.cache, HR_FILES_FOLDER, newSaveKey());
  try {
    folder.create({ intermediates: true });
    const file = new File(folder, name);
    await file.write(content);
    await give(file, folder);
  } catch (error) {
    remove(folder);
    // Without the words of the phone's own parts, so that the page says its sentence for a failure.
    throw error instanceof NotSentError ? error : new Error('', { cause: error });
  }
}

async function share(file: File, folder: Directory, { name, mimeType }: HrFile): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new NotSentError('This phone cannot share files.');
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
  removeLater(folder);
}

/** Opens the phone's share sheet with the file. */
export const shareHrFile = (made: HrFile): Promise<void> => handOn(made, (file, folder) => share(file, folder, made));

/** Opens the file in the app that this phone has for its kind, or the share sheet when it has none. */
export const openHrFile = (made: HrFile): Promise<void> =>
  handOn(made, async (file, folder) => {
    const { name, mimeType } = made;
    if (!(await file.canPreview({ mimeType }))) return share(file, folder, made);
    await file.preview({ mimeType, title: name });
    removeOnReturn(folder);
  });

/** The other app reads the file while it shows it, so it stays until the person is back here. */
function removeOnReturn(folder: Directory): void {
  // The other app can be in front by now.
  let isAway = AppState.currentState !== 'active';
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active') {
      isAway = true;
      return;
    }
    if (!isAway) return;
    subscription.remove();
    removeLater(folder);
  });
}
