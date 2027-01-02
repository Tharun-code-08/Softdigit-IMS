import { safeFileName } from '@/lib/pdf-rules';

/** The files of the app: what each kind is, and which ones may be picked. Pure rules, tested in file-kinds.test.ts. */

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TYPES: ReadonlyMap<string, string> = new Map([
  ['xlsx', XLSX_TYPE],
  ['csv', 'text/csv'],
  ['pdf', 'application/pdf'],
  ['zip', 'application/zip'],
  ['txt', 'text/plain'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
]);

/** A file that the server made, or this app. In memory: it is only on the phone while it is shared (share-file). */
export type AppFile = { name: string; mimeType: string; content: string | Uint8Array };

export const typeOfName = (name: string): string => TYPES.get(/\.([a-z]+)$/i.exec(name)?.[1].toLowerCase() ?? '') ?? 'application/octet-stream';
export const isPicture = ({ mimeType }: Pick<AppFile, 'mimeType'>) => mimeType.startsWith('image/');
/** With a name that a phone can write, and the kind that its ending says. */
export const fileOf = (name: string, content: AppFile['content']): AppFile => ({ name: safeFileName(name), mimeType: typeOfName(name), content });

/** `filename*=UTF-8''slip%20%E2%82%B9.pdf`: the only way to send a name with other letters than English ones. */
function encodedName(header: string): string | null {
  const written = /filename\*=UTF-8'[^']*'([^;]+)/i.exec(header)?.[1].trim();
  if (!written) return null;
  try {
    return decodeURIComponent(written);
  } catch {
    return null;
  }
}
/** The name the server gives a file (`Content-Disposition`), or null. */
export function nameInHeader(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  return encodedName(header) || /filename="?([^";]+)"?/i.exec(header)?.[1].trim() || null;
}

/** So many bytes at a time: a multiple of three, as each part is written out by itself. */
const AT_ONCE = 8190;
function base64Of(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += AT_ONCE) parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + AT_ONCE))));
  return parts.join('');
}
/** A picture as an address that the phone shows from the memory, without a file. */
export const pictureUri = ({ mimeType, content }: AppFile): string => (typeof content === 'string' ? '' : `data:${mimeType};base64,${base64Of(content)}`);

const KB = 1024;
const MB = KB * KB;
/** 1.2 MB, or 84 KB. */
export const formatSize = (bytes: number): string => (bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / KB))} KB`);

/** What can be picked for the server: a list from Excel, or the scan of a paper. */
export type PickedKind = 'xlsx' | 'pdf' | 'photo';
/** What the server takes for one purpose. `most`: in bytes. */
export type FileRule = { most: number; wrong: string; tooLarge: string };
/** A paper as a PDF or as a photo. */
export const paperRule = (megabytes: number): FileRule => ({
  most: megabytes * MB,
  wrong: 'Choose a PDF, JPEG or PNG file.',
  tooLarge: `This file is larger than ${megabytes} MB. Choose a smaller one.`,
});
/** With a comment on a record. Its picked files and those that are opened have a folder each, as opening one empties its folder. */
export const COMMENT_FILE = paperRule(15);
export const COMMENT_FOLDERS = { picked: 'comment-files/picked', opened: 'comment-files/opened' } as const;

/** Before the file is read, by its size alone. 0: the phone does not know it. */
export const isTooLarge = ({ most }: FileRule, size: number): boolean => size > most;

const BEGINS: Record<PickedKind, readonly (readonly number[])[]> = {
  // Every .xlsx is a zip. The server looks at what is in it.
  xlsx: [[0x50, 0x4b, 0x03, 0x04]],
  pdf: [[0x25, 0x50, 0x44, 0x46, 0x2d]],
  photo: [[0xff, 0xd8, 0xff], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
};
/** So many of its first bytes say what a file is. */
export const BEGIN_LENGTH = 8;

/**
 * Why the server would not take this file, or null. By its first bytes: what the phone says of a file is not always so. `size`:
 * of the whole file, where `bytes` are only its beginning.
 */
export function pickedProblem(kind: PickedKind, bytes: Uint8Array, rule: FileRule, size: number = bytes.length): string | null {
  if (!BEGINS[kind].some((begin) => begin.every((byte, at) => bytes[at] === byte))) return rule.wrong;
  return isTooLarge(rule, size) ? rule.tooLarge : null;
}

const KIND_WORDS: Record<PickedKind, string> = { xlsx: 'Excel file', pdf: 'PDF file', photo: 'Photo' };
/** What the person reads about the file they have picked: the phone tells no app its name. */
export const pickedLabel = (kind: PickedKind, size: number) => `${KIND_WORDS[kind]}, ${formatSize(size)}`;

/** "photo-1", and "photo-2" while there is a photo-1 already. `names`: with or without their endings. */
export function nextName(stem: string, names: readonly string[]): string {
  const taken = new Set(names.map((name) => name.replace(/\.[^.]*$/, '')));
  for (let number = 1; ; number += 1) if (!taken.has(`${stem}-${number}`)) return `${stem}-${number}`;
}
