import { AppState } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { NotSentError } from '@/lib/errors';
import type { AppFile } from '@/lib/files/file-kinds';
import { newSaveKey } from '@/lib/save-key';

/**
 * A file that the person asked to share, to open in another app or to save. It is on the phone's disk only until it is handed on.
 * What somebody saves is theirs, and stays. `into` is the folder below the app's cache that it goes through: one for each purpose, as
 * every file empties it first, and one of those that a sign-out removes (lib/auth/sign-out-rules).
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

/** Takes away every file that was made for sharing, such as one left behind when the app was closed. */
export const removeFiles = (into: string): void => remove(new Directory(Paths.cache, into));

/**
 * Writes the file, hands it on, and takes it away again at once when that failed. Each file has a folder of its own with a
 * new name: an app that was given an earlier file can never read a later one.
 */
async function handOn({ name, content }: AppFile, into: string, give: (file: File, folder: Directory) => Promise<void>): Promise<void> {
  removeFiles(into);
  const folder = new Directory(Paths.cache, into, newSaveKey());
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

async function share(file: File, folder: Directory, { name, mimeType }: AppFile): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new NotSentError('This phone cannot share files.');
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
  removeLater(folder);
}

/** Opens the phone's share sheet with the file. */
export const shareFile = (made: AppFile, into: string): Promise<void> => handOn(made, into, (file, folder) => share(file, folder, made));

/** What the phone says when somebody closes its list of folders. */
const isGivenUp = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'ERR_PICKER_CANCELLED';
/**
 * Puts the file into a folder that the person chooses. This app never takes it away: not after a while, and not at a sign-out. `mayGoOn` is asked
 * once more after that, as choosing can take a while. Answers false when there is no file, because no folder was chosen or the app was locked.
 */
export async function saveFile({ name, mimeType, content }: AppFile, mayGoOn: () => boolean): Promise<boolean> {
  let saved: File | null = null;
  try {
    const folder = await Directory.pickDirectoryAsync();
    if (!mayGoOn()) return false;
    saved = folder.createFile(name, mimeType);
    await saved.write(content);
    return true;
  } catch (error) {
    if (isGivenUp(error)) return false;
    try {
      // Nobody would see that a part of it is missing.
      saved?.delete();
    } catch {
      // The folder does not let go of it. The page says that it was not saved.
    }
    throw new Error('', { cause: error });
  }
}

/** Opens the file in the app that this phone has for its kind, or the share sheet when it has none. */
export const openFile = (made: AppFile, into: string): Promise<void> =>
  handOn(made, into, async (file, folder) => {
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
