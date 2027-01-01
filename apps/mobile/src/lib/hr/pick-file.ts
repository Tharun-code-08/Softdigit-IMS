import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { PHOTO_WORDS } from '@/lib/assistant-words';
import { NotSentError } from '@/lib/errors';
import { isTooLarge, pickedLabel, pickedProblem, tooLargeText, XLSX_TYPE, type PickedKind } from '@/lib/hr/file-kinds';
import { clearPhotoTags, PHOTO_NOT_CLEARED } from '@/lib/photo-tags';

/**
 * A file that the person picks for HR: a list from Excel, or the scan of a paper. An Excel file or a PDF is read where it lies
 * each time it is sent, so there is no copy of it on the phone. Of a photo the picker makes a copy, which goes as soon as it
 * was sent or given up (dropPicked).
 */
export type PickedFile = {
  uri: string;
  /** The name it is sent under. */
  name: string;
  type: string;
  /** For the person: the kind and the size. */
  label: string;
  /** The app's own copy. Never true for a file of the person, which must stay. */
  isCopy: boolean;
};
/** Null: nothing was picked. */
export type Picked = { file: PickedFile } | { problem: string } | null;

/** How long an upload may take on a slow connection. */
export const UPLOAD_MS = 120_000;

const UNREADABLE = 'This file could not be read. Choose it again.';
const PHOTO: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, exif: false };

/** Some phones call an Excel file from the internet only "a file". What is in it is looked at afterwards. */
export const pickExcelFile = (): Promise<Picked> => pickWithFiles('xlsx', [XLSX_TYPE, 'application/octet-stream'], { name: 'list.xlsx', type: XLSX_TYPE });
export const pickPdf = (): Promise<Picked> => pickWithFiles('pdf', ['application/pdf'], { name: 'document.pdf', type: 'application/pdf' });

async function pickWithFiles(kind: PickedKind, mimeTypes: string[], sentAs: Pick<PickedFile, 'name' | 'type'>): Promise<Picked> {
  const picked = await File.pickFileAsync({ mimeTypes });
  if (picked.canceled) return null;
  try {
    const { result } = picked;
    if (isTooLarge(kind, result.size)) return { problem: tooLargeText(kind) };
    const bytes = await result.bytes();
    const problem = pickedProblem(kind, bytes);
    return problem ? { problem } : { file: { uri: result.uri, ...sentAs, label: pickedLabel(kind, bytes.length), isCopy: false } };
  } catch {
    return { problem: UNREADABLE };
  }
}

/** One photo of a paper, without what the camera wrote beside it, such as the place. */
export async function pickPhoto(from: 'camera' | 'gallery'): Promise<Picked> {
  const isCamera = from === 'camera';
  let uri: string | undefined;
  try {
    const { granted } = isCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!granted) return { problem: isCamera ? PHOTO_WORDS.cameraDenied : PHOTO_WORDS.galleryDenied };
    const picked = isCamera ? await ImagePicker.launchCameraAsync(PHOTO) : await ImagePicker.launchImageLibraryAsync(PHOTO);
    uri = picked.assets?.[0]?.uri;
    if (!uri) return null;
    const ready = await readyPhoto(uri);
    if ('problem' in ready) dropCopy(uri);
    return ready;
  } catch {
    if (uri) dropCopy(uri);
    return { problem: PHOTO_WORDS.pickFailed };
  }
}

async function readyPhoto(uri: string): Promise<{ file: PickedFile } | { problem: string }> {
  const copy = new File(uri);
  const problem = pickedProblem('photo', await copy.bytes());
  if (problem) return { problem };
  const cleared = await clearPhotoTags(uri, 'photo');
  return cleared ? { file: { uri, ...cleared, label: pickedLabel('photo', copy.size), isCopy: true } } : { problem: PHOTO_NOT_CLEARED };
}

function dropCopy(uri: string): void {
  try {
    const copy = new File(uri);
    if (copy.exists) copy.delete();
  } catch {
    // It goes at the next sign-out, with everything the picker has left.
  }
}
/**
 * Takes away every photo the picker has copied, such as one that was in a form when the app was closed. Only when the app starts:
 * later a form can still need its photo.
 */
export function removePickedCopies(): void {
  try {
    const copies = new Directory(Paths.cache, 'ImagePicker');
    if (copies.exists) copies.delete();
  } catch {
    // In use: it goes the next time.
  }
}
/** After it was sent, when another one is picked, and when the window closes. */
export function dropPicked(file: PickedFile | null): void {
  if (file?.isCopy) dropCopy(file.uri);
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
 * From where the upload takes the file. The file of the person goes as its content, held in the memory: an online store hands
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
