import { safeFileName } from '@/lib/pdf-rules';

/** The files of HR: what each kind is, and which ones the server takes. Pure rules, tested in file-kinds.test.ts. */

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
export type HrFile = { name: string; mimeType: string; content: string | Uint8Array };

export const typeOfName = (name: string): string => TYPES.get(/\.([a-z]+)$/i.exec(name)?.[1].toLowerCase() ?? '') ?? 'application/octet-stream';
export const isPicture = ({ mimeType }: Pick<HrFile, 'mimeType'>) => mimeType.startsWith('image/');
/** With a name that a phone can write, and the kind that its ending says. */
export const fileOf = (name: string, content: HrFile['content']): HrFile => ({ name: safeFileName(name), mimeType: typeOfName(name), content });

/** The name the server gives a file (`Content-Disposition`), or null. */
export function nameInHeader(header: unknown): string | null {
  return (typeof header === 'string' && /filename="?([^";]+)"?/i.exec(header)?.[1].trim()) || null;
}

/** So many bytes at a time: a multiple of three, as each part is written out by itself. */
const AT_ONCE = 8190;
function base64Of(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += AT_ONCE) parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + AT_ONCE))));
  return parts.join('');
}
/** A picture as an address that the phone shows from the memory, without a file. */
export const pictureUri = ({ mimeType, content }: HrFile): string => (typeof content === 'string' ? '' : `data:${mimeType};base64,${base64Of(content)}`);

/** 1.2 MB, or 84 KB. */
export const formatSize = (bytes: number): string => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** What can be picked for the server: a list from Excel, or the scan of a paper. */
export type PickedKind = 'xlsx' | 'pdf' | 'photo';
type Rule = { most: number; wrong: string; tooLarge: string };
const MB = 1024 * 1024;
const DOCUMENT: Rule = { most: 5 * MB, wrong: 'Choose a PDF, JPEG or PNG file.', tooLarge: 'This file is larger than 5 MB. Choose a smaller one.' };
const RULES: Record<PickedKind, Rule> = {
  xlsx: { most: 2 * MB, wrong: 'Choose an Excel file that ends in .xlsx.', tooLarge: 'This file is larger than 2 MB. Split it into two.' },
  pdf: DOCUMENT,
  photo: DOCUMENT,
};

/** Before the file is read, by its size alone. 0: the phone does not know it. */
export const isTooLarge = (kind: PickedKind, size: number) => size > RULES[kind].most;
export const tooLargeText = (kind: PickedKind) => RULES[kind].tooLarge;

const BEGINS: Record<PickedKind, readonly (readonly number[])[]> = {
  // Every .xlsx is a zip. The server looks at what is in it.
  xlsx: [[0x50, 0x4b, 0x03, 0x04]],
  pdf: [[0x25, 0x50, 0x44, 0x46, 0x2d]],
  photo: [[0xff, 0xd8, 0xff], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
};

/** Why the server would not take this file, or null. By its first bytes: what the phone says of a file is not always so. */
export function pickedProblem(kind: PickedKind, bytes: Uint8Array): string | null {
  if (!BEGINS[kind].some((begin) => begin.every((byte, at) => bytes[at] === byte))) return RULES[kind].wrong;
  return isTooLarge(kind, bytes.length) ? RULES[kind].tooLarge : null;
}

const KIND_WORDS: Record<PickedKind, string> = { xlsx: 'Excel file', pdf: 'PDF file', photo: 'Photo' };
/** What the person reads about the file they have picked: the phone tells no app its name. */
export const pickedLabel = (kind: PickedKind, size: number) => `${KIND_WORDS[kind]}, ${formatSize(size)}`;
