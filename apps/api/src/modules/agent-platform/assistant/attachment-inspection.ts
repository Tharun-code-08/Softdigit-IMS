import { BadRequestException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { memoryStorage } from 'multer';
import { IMPORT_UPLOAD_HARD_LIMIT } from '@/modules/data-import/import-multer.options';
import type { AiAttachment } from '../ai/provider/ai-provider.interface';

/** Largest photo read (Claude reads images up to 5 MB). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Largest PDF read. */
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

const SPREADSHEET = /\.(csv|xlsx|xls)$/i;
const DOCUMENT = /\.(jpe?g|png|webp|pdf)$/i;
/** The image types a phone's picker declares — by MIME, because phones often send names with no extension. */
const IMAGE_MIME = /^image\/(jpe?g|pjpeg|jpg|png|webp|hei[cf])$/i;

export const isSpreadsheet = (name: string) => SPREADSHEET.test(name);

/** An upload the reading engine can take: by its name OR by the MIME its phone's picker declared. */
export function isAcceptableDocumentUpload(file: Pick<Express.Multer.File, 'originalname' | 'mimetype'>): boolean {
  const name = file.originalname ?? '';
  if (SPREADSHEET.test(name) || DOCUMENT.test(name)) return true;
  const mime = (file.mimetype ?? '').toLowerCase();
  if (IMAGE_MIME.test(mime) || mime === 'application/pdf') return true;
  // A name with no extension at all, with an image or PDF content type: an Android camera or chat app.
  return !/\.[a-z0-9]+$/i.test(name) && (mime.startsWith('image/') || mime === 'application/pdf');
}

/** The most photos one message may carry (the reading engine's own limit, AI_READING_MAX_IMAGES, is checked after). */
export const MAX_UPLOAD_PHOTOS = 6;
/** A photo straight from a phone camera: the reading engine shrinks it, so the limit is only on the upload. */
export const MAX_UPLOAD_PHOTO_BYTES = 12 * 1024 * 1024;

/** What the AI is asked when a document arrives with no words (the panel and WhatsApp). */
export const READ_DOCUMENT = 'Read this document. Tell me briefly what it is, and if it is something you can draft, draft it.';

/**
 * The paperclip in Ask AI takes spreadsheets (to Data import, AI-2) and photos or PDFs (read by the AI, AI-3).
 * In memory only: nothing is stored. The bytes are checked against the type in inspectDocument.
 */
export const assistantAttachmentMulterOptions: MulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: Math.max(IMPORT_UPLOAD_HARD_LIMIT, MAX_PDF_BYTES), files: 1, fields: 5, fieldSize: 2048, parts: 7 },
  fileFilter: (_req, file, cb) => {
    if (!isAcceptableDocumentUpload(file)) {
      cb(new BadRequestException({ code: 'UNSUPPORTED_FILE_TYPE', message: 'Attach an Excel or CSV file, a photo (JPG, PNG, WebP) or a PDF' }), false);
      return;
    }
    cb(null, true);
  },
};

/** The fields beside the photos (the key, the chat, the words, the page and what comes next). */
const PHOTO_FIELDS = 8;

/** Photos and PDFs of a note, several at once (the pages of one paper), for the reading engine. In memory only. */
export const assistantPhotosMulterOptions: MulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_PHOTO_BYTES + 1024, files: MAX_UPLOAD_PHOTOS, fields: PHOTO_FIELDS, fieldSize: 2048, parts: MAX_UPLOAD_PHOTOS + PHOTO_FIELDS + 1 },
  fileFilter: (_req, file, cb) => {
    const mime = (file.mimetype ?? '').toLowerCase();
    if (!DOCUMENT.test(file.originalname ?? '') && !IMAGE_MIME.test(mime) && !(mime.startsWith('image/') || mime === 'application/pdf')) {
      cb(new BadRequestException({ code: 'UNSUPPORTED_FILE_TYPE', message: 'Attach photos (JPG, PNG, WebP) or a PDF of the paper.' }), false);
      return;
    }
    cb(null, true);
  },
};

/** Half a minute of two channels at the highest rate that a phone records at. */
const MAX_VOICE_BYTES = 6 * 1024 * 1024;

/** A spoken question. In memory only: the sound is never stored. What it is, its bytes say (voice/wav.ts). */
export const assistantVoiceMulterOptions: MulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: MAX_VOICE_BYTES, files: 1, fields: 4, fieldSize: 256, parts: 6 },
};

/** The type the file's first bytes show, whatever its name says. */
function sniff(buffer: Buffer): AiAttachment['mediaType'] | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buffer.length >= 5 && buffer.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

/**
 * A photo or PDF ready for the AI: its real type from its bytes (a renamed file is refused), within the size limit
 * for that type, as base64.
 */
export function inspectDocument(file: Pick<Express.Multer.File, 'originalname' | 'buffer' | 'size'>, limits: { image?: number } = {}): AiAttachment {
  const mediaType = sniff(file.buffer);
  const name = (file.originalname ?? 'document').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'document';
  // A phone's picker can send a picture with no extension at all; the ending only matters when it contradicts the bytes.
  const ending = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? null;
  const saysPdf = ending === 'pdf';
  const saysOther = ending != null && ending !== 'pdf';
  if (!mediaType || (saysPdf && mediaType !== 'application/pdf') || (saysOther && mediaType === 'application/pdf')) {
    throw new BadRequestException({ code: 'FILE_CONTENT_MISMATCH', message: 'That file is not the photo or PDF its name says. Save it again as JPG, PNG or PDF.' });
  }
  const kind = mediaType === 'application/pdf' ? 'pdf' : 'image';
  const limit = kind === 'pdf' ? MAX_PDF_BYTES : (limits.image ?? MAX_IMAGE_BYTES);
  if (file.buffer.length > limit) {
    throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: kind === 'pdf' ? 'PDFs can be up to 10 MB.' : `Photos can be up to ${Math.round(limit / 1_048_576)} MB. Take it again at a lower size, or crop it.` });
  }
  if (!file.buffer.length) throw new BadRequestException({ code: 'EMPTY_FILE', message: 'That file is empty.' });
  return { kind, mediaType, data: file.buffer.toString('base64'), name };
}

/** Several photos or PDFs of one paper, each checked against its real type and size, in the order sent. */
export function inspectPhotos(files: ReadonlyArray<Pick<Express.Multer.File, 'originalname' | 'buffer' | 'size'>>): AiAttachment[] {
  if (!files.length) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach at least one photo.' });
  return files.map((file) => inspectDocument(file, { image: MAX_UPLOAD_PHOTO_BYTES }));
}
