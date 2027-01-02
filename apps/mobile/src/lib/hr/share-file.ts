import { HR_FILES_FOLDER } from '@/lib/auth/sign-out-rules';
import { openFile, removeFiles, saveFile, shareFile } from '@/lib/files/share-file';
import type { HrFile } from '@/lib/hr/file-kinds';

/**
 * The files of HR go through a folder of their own. What lies there is the only HR data that is ever on the phone's disk, and only until it is
 * handed on. Pages use hooks/use-hr-files, which looks first whether they still may.
 */
export const removeHrFiles = (): void => removeFiles(HR_FILES_FOLDER);
export const shareHrFile = (made: HrFile): Promise<void> => shareFile(made, HR_FILES_FOLDER);
export const openHrFile = (made: HrFile): Promise<void> => openFile(made, HR_FILES_FOLDER);
export const saveHrFile = saveFile;
