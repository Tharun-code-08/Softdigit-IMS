import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { AiAttachment } from '../ai/provider/ai-provider.interface';

/** The longest side the model takes without shrinking the photo itself (and 4784 tokens for the whole image). */
export const MODEL_MAX_EDGE = 2576;

export type IncomingFile = { buffer: Buffer; mimeType: string; name: string };

export type PreparedImage = AiAttachment & {
  /** The photo as stored and sent: upright, at most MODEL_MAX_EDGE on its long side. PDFs are passed through. */
  buffer: Buffer;
  width: number | null;
  height: number | null;
};

export type ImageLimits = { maxFiles: number; maxBytes: number };

/** A file the reader cannot take; `message` is what the person is told. */
export class ReadingInputError extends Error {
  constructor(
    readonly code: 'too_many' | 'too_large' | 'unsupported' | 'unreadable' | 'heic' | 'empty',
    message: string,
  ) {
    super(message);
    this.name = 'ReadingInputError';
  }
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
const HEIC_TYPES = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']);

function bytesLabel(bytes: number): string {
  return `${Math.round(bytes / 1_048_576)} MB`;
}

/**
 * Makes photos ready for the reading model: turned upright using the camera's own orientation, shrunk to what the
 * model can use (a phone photo is 4000 px or more; sending it whole costs the same tokens as sending 2576 px but
 * loses small writing), flattened onto white (a PNG with a clear background reads as black), and saved as a JPEG.
 * The same photo sent twice is read once. A PDF is passed through. HEIC (an iPhone's own format) cannot be decoded
 * here: the browser converts it before upload, and WhatsApp already sends JPEG.
 */
export async function prepareImages(files: IncomingFile[], limits: ImageLimits): Promise<PreparedImage[]> {
  if (files.length === 0) throw new ReadingInputError('empty', 'Attach a photo of the note.');
  const seen = new Set<string>();
  const unique: IncomingFile[] = [];
  for (const file of files) {
    const digest = createHash('sha256').update(file.buffer).digest('hex');
    if (seen.has(digest)) continue;
    seen.add(digest);
    unique.push(file);
  }
  if (unique.length > limits.maxFiles) {
    throw new ReadingInputError('too_many', `Send up to ${limits.maxFiles} photos at a time. For a longer note, send the rest in a second message.`);
  }

  const out: PreparedImage[] = [];
  for (const file of unique) {
    const mime = file.mimeType.split(';')[0].trim().toLowerCase();
    if (file.buffer.length === 0) throw new ReadingInputError('empty', `${file.name} is empty.`);
    if (file.buffer.length > limits.maxBytes) {
      throw new ReadingInputError('too_large', `${file.name} is too large (${bytesLabel(file.buffer.length)}). Photos can be up to ${bytesLabel(limits.maxBytes)}.`);
    }
    if (mime === 'application/pdf') {
      out.push({ kind: 'pdf', mediaType: 'application/pdf', data: file.buffer.toString('base64'), name: file.name, buffer: file.buffer, width: null, height: null });
      continue;
    }
    if (HEIC_TYPES.has(mime)) {
      throw new ReadingInputError('heic', `${file.name} is an iPhone photo format that cannot be read here. Send it as a JPEG (in Settings, Camera, Formats, choose Most Compatible).`);
    }
    if (!IMAGE_TYPES.has(mime)) {
      throw new ReadingInputError('unsupported', `${file.name} is not a photo or PDF. Send a JPEG, PNG or WebP picture, or a PDF.`);
    }
    try {
      const { data, info } = await sharp(file.buffer, { failOn: 'none' })
        .rotate()
        .resize({ width: MODEL_MAX_EDGE, height: MODEL_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 88, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      out.push({ kind: 'image', mediaType: 'image/jpeg', data: data.toString('base64'), name: file.name, buffer: data, width: info.width, height: info.height });
    } catch {
      throw new ReadingInputError('unreadable', `${file.name} could not be opened as a picture. Try taking the photo again.`);
    }
  }
  return out;
}
