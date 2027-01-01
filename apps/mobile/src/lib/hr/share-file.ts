import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { newSaveKey } from '@/lib/save-key';
import { HR_FILES_FOLDER } from '@/lib/auth/sign-out-rules';

/** The app that was chosen can still be reading the file when the person is back here. */
const STAYS_MS = 60_000;

const remove = (folder: Directory) => {
  try {
    if (folder.exists) folder.delete();
  } catch {
    // In use: it goes the next time.
  }
};

/** Takes away every file of HR that was made for sharing, such as one left behind when the app was closed. */
export const removeHrFiles = (): void => remove(new Directory(Paths.cache, HR_FILES_FOLDER));

/**
 * Writes a file with HR data and opens the phone's share sheet. It is the only HR data that is ever on the phone's disk, and
 * only until it was shared. Each file has a folder of its own with a new name: an app that was given an earlier file can
 * never read a later one.
 */
export async function shareHrFile({ name, mimeType, content }: { name: string; mimeType: string; content: string | Uint8Array }): Promise<void> {
  removeHrFiles();
  if (!(await Sharing.isAvailableAsync())) throw new Error('This phone cannot share files.');
  const folder = new Directory(Paths.cache, HR_FILES_FOLDER, newSaveKey());
  try {
    folder.create({ intermediates: true });
    const file = new File(folder, name);
    await file.write(content);
    await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
  } catch (error) {
    remove(folder);
    throw error;
  }
  setTimeout(() => remove(folder), STAYS_MS);
}
