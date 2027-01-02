/**
 * Photos of a paper sent from the chat: what may be sent, and what is said while it is sent and read. The server checks every file again. No React Native imports: tested in chat-photos.test.ts.
 */

import { CHAT_WORDS } from '@/lib/assistant-words';

/** A photo or a scanned page on this phone. */
export type LocalPhoto = { uri: string; name: string; type: string; size?: number };

/** What the reader takes as one paper, where the server does not say it. */
const MAX_PHOTOS = 4;
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
export const PHOTO_NOTE_MAX = 500;
/** How long an answer is waited for once all pages have gone. Reading takes longer than a question. */
export const PHOTO_TIMEOUT_MS = 180_000;

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const MB = 1024 * 1024;

/** How many pages one paper may have, and how large each may be, in bytes. */
export type PhotoLimits = { pages: number; bytesEach: number };
const limitOf = (value: unknown, otherwise: number): number => (typeof value === 'number' && value >= 1 ? value : otherwise);
/** As the server says it: in `photos` of GET /assistant/status. */
export const photoLimits = (photos: { pages?: unknown; bytesEach?: unknown } | null | undefined): PhotoLimits => ({
  pages: limitOf(photos?.pages, MAX_PHOTOS),
  bytesEach: limitOf(photos?.bytesEach, MAX_PHOTO_BYTES),
});

/**
 * A picked picture ready to send, or why it cannot be. The name carries the type the bytes are, since the server
 * refuses a file whose name says otherwise. `largest`: what the server takes, in bytes.
 */
export function usablePhoto(asset: { uri: string; mimeType?: string | null; fileSize?: number | null }, largest = MAX_PHOTO_BYTES): { photo: LocalPhoto } | { problem: string } {
  const type = (asset.mimeType ?? 'image/jpeg').toLowerCase().replace('image/jpg', 'image/jpeg');
  const extension = Object.prototype.hasOwnProperty.call(EXTENSIONS, type) ? EXTENSIONS[type] : undefined;
  if (!extension) return { problem: 'That picture is in a format that cannot be read. Use a JPG, PNG or WebP picture.' };
  if (asset.fileSize && asset.fileSize > largest) return { problem: `That picture is larger than ${Math.floor(largest / MB)} MB. Take it again at a smaller size.` };
  return { photo: { uri: asset.uri, name: `photo.${extension}`, type, ...(asset.fileSize ? { size: asset.fileSize } : {}) } };
}

/** The names the pages are sent under. */
export const pageName = (photo: LocalPhoto, index: number, total: number): string =>
  total === 1 ? photo.name : `page-${index + 1}.${photo.name.split('.').pop() ?? 'jpg'}`;

/** `label`: in words, what the answer is being made from. */
export type PhotoStage = { step: string; lines?: number; label?: string } | null | undefined;

/** How far the reading has got. */
export function stageWords(stage: PhotoStage): string {
  switch (stage?.step) {
    case 'matching':
      return stage.lines ? `Matching ${stage.lines} ${stage.lines === 1 ? 'line' : 'lines'} to your products…` : 'Matching your products…';
    case 'checking':
      return 'Checking the figures…';
    case 'answering':
      return stage.label ?? 'Writing the answer…';
    default:
      return 'Reading the photo…';
  }
}

/** What is done for a typed question. */
export const questionWords = (stage: PhotoStage): string => stage?.label ?? CHAT_WORDS.working;

/** How much of a paper has gone: "1.2 of 1.9 MB". */
export function sentText({ sent, total }: { sent: number; total: number }): string {
  const inMb = (bytes: number) => (bytes / MB).toFixed(1);
  return `${inMb(Math.min(sent, total))} of ${inMb(Math.max(total, MB / 10))} MB`;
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
