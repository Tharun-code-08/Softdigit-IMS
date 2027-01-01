/**
 * Photos of a paper sent from the chat: what may be sent, how the saved question reads, and what is said while it is
 * read. The server checks every file again. No React Native imports: tested in chat-photos.test.ts.
 */

/** A photo chosen on the phone, kept in memory only. */
export type LocalPhoto = { uri: string; name: string; type: string; size?: number };

/** The most pages the reader takes as one paper. */
export const MAX_PHOTOS = 4;
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
export const PHOTO_NOTE_MAX = 500;
/** Reading takes longer than a question. */
export const PHOTO_TIMEOUT_MS = 180_000;

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const MB = 1024 * 1024;

/**
 * A picked picture ready to send, or why it cannot be. The name carries the type the bytes are, since the server
 * refuses a file whose name says otherwise. `largest`: what the server takes, in bytes.
 */
export function usablePhoto(asset: { uri: string; mimeType?: string | null; fileSize?: number | null }, largest = MAX_PHOTO_BYTES): { photo: LocalPhoto } | { problem: string } {
  const type = (asset.mimeType ?? 'image/jpeg').toLowerCase().replace('image/jpg', 'image/jpeg');
  const extension = Object.prototype.hasOwnProperty.call(EXTENSIONS, type) ? EXTENSIONS[type] : undefined;
  if (!extension) return { problem: 'That picture is in a format that cannot be read. Use a JPG, PNG or WebP picture.' };
  if (asset.fileSize && asset.fileSize > largest) return { problem: `That picture is larger than ${largest / MB} MB. Take it again at a smaller size.` };
  return { photo: { uri: asset.uri, name: `photo.${extension}`, type, ...(asset.fileSize ? { size: asset.fileSize } : {}) } };
}

/** The names the pages are sent under. */
export const pageName = (photo: LocalPhoto, index: number, total: number): string =>
  total === 1 ? photo.name : `page-${index + 1}.${photo.name.split('.').pop() ?? 'jpg'}`;

/** What the saved question will say, so a lost request is found again in the chat. */
export function photoTurnText(note: string, photos: LocalPhoto[]): string {
  const said = note.trim();
  if (said) return said;
  return photos.length === 1 ? `Attached ${pageName(photos[0], 0, 1)}` : `Attached ${photos.length} photos`;
}

export type PhotoStage = { step: string; lines?: number } | null | undefined;

/** How far the reading has got. */
export function stageWords(stage: PhotoStage): string {
  switch (stage?.step) {
    case 'matching':
      return stage.lines ? `Matching ${stage.lines} ${stage.lines === 1 ? 'line' : 'lines'} to your products…` : 'Matching your products…';
    case 'checking':
      return 'Checking the figures…';
    case 'answering':
      return 'Writing the answer…';
    default:
      return 'Reading the photo…';
  }
}

export type ReadingPage = { reading: number; index: number };

/** Every kept page of the readings named on messages, each once; `only` narrows it to one reading. */
export function readingPages(photos: { reading: number; count: number }[], only?: number): ReadingPage[] {
  const pages: ReadingPage[] = [];
  const seen = new Set<number>();
  for (const { reading, count } of photos) {
    if (seen.has(reading) || (only !== undefined && reading !== only)) continue;
    seen.add(reading);
    for (let index = 0; index < count; index += 1) pages.push({ reading, index });
  }
  return pages;
}

/** A WhatsApp picture or file is saved as "[photo] caption" or "[file: name] caption": the words to show for it. */
export function whatsAppText(text: string): string {
  const match = text.match(/^\[(?:photo|file(?::\s*([^\]]*))?)\]\s*/i);
  if (!match) return text;
  return text.slice(match[0].length) || (match[1] ?? '').trim();
}
