/**
 * Photos of a paper, made ready in the browser before they are sent: an iPhone's HEIC becomes a JPEG, and a huge photo
 * is shrunk (the AI never sees more than a few thousand pixels anyway, so nothing it could read is lost).
 */

/** Photos and PDFs the assistant reads, as the file picker names them. */
export const PHOTO_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.pdf'] as const;
/** Most photos in one message (the reading engine's limit). */
export const MAX_PHOTOS = 4;
/** The server refuses a photo above this. */
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
/** A photo above this many bytes, or this many pixels on its long side, is shrunk before it is sent. */
const SHRINK_ABOVE_BYTES = 6 * 1024 * 1024;
const MAX_SIDE = 3000;

export const isPhotoName = (name: string) => /\.(jpe?g|png|webp|heic|heif|pdf)$/i.test(name);
/** The image types a phone's photo picker sends (an Android camera often declares a JPEG as `image/jpg`). */
export const PHOTO_MIME = /^image\/(jpe?g|pjpeg|jpg|png|webp|hei[cf])$/i;

/** A photo or PDF however the phone's picker names it: many phones send no extension at all (`blob`, `image`, `IMG_1234`). */
export const isPhotoFile = (file: Pick<File, 'name' | 'type'>): boolean =>
  isPhotoName(file.name) || PHOTO_MIME.test(file.type) || file.type === 'application/pdf';

/** Gives an extensionless file its type's ending, so the rest of the pipeline (and the server) can tell what it is. */
export function namedForUpload(file: File): File {
  if (/\.[a-z0-9]+$/i.test(file.name)) return file;
  const type = file.type.toLowerCase();
  const extension = type === 'application/pdf' ? '.pdf'
    : type === 'image/png' ? '.png'
    : type === 'image/webp' ? '.webp'
    : PHOTO_MIME.test(type) ? '.jpg'
    : '';
  if (!extension) return file;
  return new File([file], `${file.name || 'photo'}${extension}`, { type: file.type || undefined, lastModified: file.lastModified });
}
export const isHeic = (file: Pick<File, 'name' | 'type'>) => /\.(heic|heif)$/i.test(file.name) || /^image\/hei[cf]$/i.test(file.type);

export class PhotoPrepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PhotoPrepError';
  }
}

/** The size a picture is drawn at so its long side is at most `max`, keeping its shape. */
export function fitWithin(width: number, height: number, max = MAX_SIDE): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= max) return { width, height };
  const scale = max / long;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The name a converted photo is sent under: the same, ending in .jpg. */
export const jpegName = (name: string) => `${name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`;

async function toJpeg(file: File): Promise<File> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PhotoPrepError(
      isHeic(file)
        ? 'This browser cannot open HEIC photos. Send the photo as a JPG (on an iPhone: Settings, Camera, Formats, Most Compatible), or use Safari.'
        : 'That photo could not be opened. Try taking it again.',
    );
  }
  try {
    const size = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new PhotoPrepError('That photo could not be prepared. Try again.');
    // White under transparent parts, so a PNG screenshot does not turn black.
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new PhotoPrepError('That photo could not be prepared. Try again.');
    return new File([blob], jpegName(file.name), { type: 'image/jpeg', lastModified: file.lastModified });
  } finally {
    bitmap.close?.();
  }
}

/** One photo or PDF made ready to send. PDFs and ordinary photos go as they are. */
export async function preparePhoto(input: File): Promise<File> {
  const file = namedForUpload(input);
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return file;
  const prepared = isHeic(file) || file.size > SHRINK_ABOVE_BYTES ? await toJpeg(file).catch((err) => {
    // A big photo the browser cannot shrink goes as it is when the server will take it (the size check below says if not).
    if (!isHeic(file)) return file;
    throw err;
  }) : file;
  if (prepared.size > MAX_PHOTO_BYTES) throw new PhotoPrepError('That photo is too large (the limit is 12 MB). Take it again at a lower size, or crop it.');
  return prepared;
}

/** What to do with files picked or dropped into the chat: a spreadsheet alone, or photos together, or a reason why not. */
export function sortPicked(
  files: File[],
  options: { readsDocuments: boolean; isSpreadsheet: (name: string) => boolean },
): { kind: 'spreadsheet'; file: File } | { kind: 'photos'; files: File[] } | { kind: 'refused'; message: string } {
  const sheets = files.filter((f) => options.isSpreadsheet(f.name));
  const photos = files.filter(isPhotoFile);
  if (!files.length) return { kind: 'refused', message: '' };
  if (sheets.length && photos.length) return { kind: 'refused', message: 'Attach a spreadsheet on its own, or photos together, not both at once.' };
  if (sheets.length) {
    return sheets.length > 1 ? { kind: 'refused', message: 'Attach one spreadsheet at a time.' } : { kind: 'spreadsheet', file: sheets[0]! };
  }
  if (photos.length === files.length && photos.length) {
    if (!options.readsDocuments) return { kind: 'refused', message: 'Attach an Excel or CSV file.' };
    if (photos.length > MAX_PHOTOS) return { kind: 'refused', message: `Attach up to ${MAX_PHOTOS} photos at a time (the pages of one paper).` };
    return { kind: 'photos', files: photos };
  }
  return { kind: 'refused', message: options.readsDocuments ? 'Attach an Excel or CSV file, a photo (JPG, PNG, WebP, HEIC) or a PDF.' : 'Attach an Excel or CSV file.' };
}
