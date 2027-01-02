import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { PHOTO_WORDS } from '@/lib/assistant-words';
import { NotSentError } from '@/lib/errors';
import { BEGIN_LENGTH, isTooLarge, pickedLabel, pickedProblem, XLSX_TYPE, type FileRule, type PickedKind } from '@/lib/files/file-kinds';
import { clearPhotoTags, PHOTO_NOT_CLEARED } from '@/lib/photo-tags';
import { newSaveKey } from '@/lib/save-key';

/**
 * A file that the person picks: a list from Excel, or a paper as a PDF or a photo. Of a photo the picker makes a copy, and of a file
 * this app makes one when it is told a folder for it. A copy goes as soon as it was sent or given up (dropPicked).
 */
export type PickedFile = {
  uri: string;
  /** The name it is sent under. */
  name: string;
  type: string;
  /** In bytes, as it is sent. */
  size: number;
  /** For the person: the kind and the size. */
  label: string;
  /** The app's own copy. Never true for a file of the person, which must stay. */
  isCopy: boolean;
  /** A folder that is there only for this copy. */
  folder?: string;
};
/** Null: nothing was picked. */
export type Picked = { file: PickedFile } | { problem: string } | null;

/** How long an upload may take on a slow connection. */
export const UPLOAD_MS = 120_000;

const UNREADABLE = 'This file could not be read. Choose it again.';
const PHOTO: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, exif: false };

export type PickOptions = {
  /** What the server takes for this purpose. */
  rule: FileRule;
  /** The name it is sent under, without its ending. */
  name?: string;
  /**
   * A folder below the app's cache, into which a file is copied to be sent from there. Without it the file is read where it
   * lies, into the memory, and sent out of it: only for small ones. The folder has to be one of those that a sign-out removes.
   */
  into?: string;
};

export const pickPdf = ({ name = 'document', ...options }: PickOptions): Promise<Picked> => pickOne('pdf', ['application/pdf'], { name: `${name}.pdf`, type: 'application/pdf' }, options);
/** Some phones call an Excel file from the internet only "a file". What is in it is looked at afterwards. */
export const pickExcel = ({ name = 'list', ...options }: PickOptions): Promise<Picked> =>
  pickOne('xlsx', [XLSX_TYPE, 'application/octet-stream'], { name: `${name}.xlsx`, type: XLSX_TYPE }, options);

async function pickOne(kind: PickedKind, mimeTypes: string[], sentAs: Pick<PickedFile, 'name' | 'type'>, { rule, into }: Omit<PickOptions, 'name'>): Promise<Picked> {
  const picked = await File.pickFileAsync({ mimeTypes });
  if (picked.canceled) return null;
  try {
    const { result } = picked;
    if (isTooLarge(rule, result.size)) return { problem: rule.tooLarge };
    if (into) return await copyOf(result, kind, sentAs, rule, into);
    const bytes = await result.bytes();
    const problem = pickedProblem(kind, bytes, rule);
    return problem ? { problem } : { file: { uri: result.uri, ...sentAs, size: bytes.length, label: pickedLabel(kind, bytes.length), isCopy: false } };
  } catch {
    return { problem: UNREADABLE };
  }
}

/** Only its first bytes are read: what it is called on the phone, and how large it is, is not always known before. */
async function copyOf(original: File, kind: PickedKind, sentAs: Pick<PickedFile, 'name' | 'type'>, rule: FileRule, into: string): Promise<Picked> {
  const folder = new Directory(Paths.cache, into, newSaveKey());
  let isKept = false;
  try {
    folder.create({ intermediates: true });
    const copy = new File(folder, sentAs.name);
    await original.copy(copy);
    const { size } = copy;
    const problem = pickedProblem(kind, await beginOf(copy), rule, size);
    if (problem) return { problem };
    isKept = true;
    return { file: { uri: copy.uri, ...sentAs, size, label: pickedLabel(kind, size), isCopy: true, folder: folder.uri } };
  } finally {
    if (!isKept) remove(folder);
  }
}
async function beginOf(file: File): Promise<Uint8Array> {
  const handle = file.open(FileMode.ReadOnly);
  try {
    return await handle.readBytes(BEGIN_LENGTH);
  } finally {
    handle.close();
  }
}

/** One photo of a paper, without what the camera wrote beside it, such as the place. */
export async function pickPhoto(from: 'camera' | 'gallery', { rule, name = 'photo' }: Omit<PickOptions, 'into'>): Promise<Picked> {
  const isCamera = from === 'camera';
  let uri: string | undefined;
  try {
    const { granted } = isCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!granted) return { problem: isCamera ? PHOTO_WORDS.cameraDenied : PHOTO_WORDS.galleryDenied };
    const picked = isCamera ? await ImagePicker.launchCameraAsync(PHOTO) : await ImagePicker.launchImageLibraryAsync(PHOTO);
    uri = picked.assets?.[0]?.uri;
    if (!uri) return null;
    const ready = await readyPhoto(uri, rule, name);
    if ('problem' in ready) remove(new File(uri));
    return ready;
  } catch {
    if (uri) remove(new File(uri));
    return { problem: PHOTO_WORDS.pickFailed };
  }
}

async function readyPhoto(uri: string, rule: FileRule, name: string): Promise<{ file: PickedFile } | { problem: string }> {
  const copy = new File(uri);
  const problem = pickedProblem('photo', await copy.bytes(), rule);
  if (problem) return { problem };
  const cleared = await clearPhotoTags(uri, name);
  if (!cleared) return { problem: PHOTO_NOT_CLEARED };
  // Smaller than before, without its tags.
  const { size } = copy;
  return { file: { uri, ...cleared, size, label: pickedLabel('photo', size), isCopy: true } };
}

function remove(copy: File | Directory): void {
  try {
    if (copy.exists) copy.delete();
  } catch {
    // In use. It goes at the next sign-out, with everything else that was left.
  }
}
/**
 * Takes away every photo the picker has copied, such as one that was in a form when the app was closed. Only when the app starts:
 * later a form can still need its photo.
 */
export const removePickedCopies = (): void => remove(new Directory(Paths.cache, 'ImagePicker'));
/** After it was sent, when another one is picked, and when the window closes. */
export function dropPicked(file: PickedFile | null): void {
  if (file?.isCopy) remove(file.folder ? new Directory(file.folder) : new File(file.uri));
}

/**
 * What is sent: the fields, and after them the file, as `file`. Made anew for each request. Throws when the file is gone: sent
 * like that, it would look as if no answer had come back.
 */
export async function formWith(file: PickedFile, fields: Record<string, string | undefined> = {}): Promise<FormData> {
  const uri = await sourceOf(file);
  const form = new FormData();
  for (const [field, value] of Object.entries(fields)) if (value !== undefined) form.append(field, value);
  form.append('file', { uri, name: file.name, type: file.type } as unknown as Blob);
  return form;
}

/**
 * From where the upload takes the file. A file of the person goes as its content, held in the memory: an online store hands
 * one over as a stream, and an upload has to say first how long it is.
 */
async function sourceOf({ uri, type, isCopy }: PickedFile): Promise<string> {
  try {
    const file = new File(uri);
    if (!isCopy) return `data:${type};base64,${await file.base64()}`;
    if (file.exists) return uri;
  } catch {
    // Not to be read any more.
  }
  throw new NotSentError('The file is not there any more. Choose it again.');
}
