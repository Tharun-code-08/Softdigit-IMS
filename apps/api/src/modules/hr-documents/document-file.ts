import type { HrDocumentKind, HrDocumentType } from '@prisma/client';
import { inDrawingTurn } from '../../common/private-files/file-turns';
import { isFaultOfServer, isTooManyPixels, redraw } from '../../common/private-files/pictures';
import { badDocument } from './document-refusals';

/** The file of a document: which type it is, and what of it is kept. No database here. */
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
/** The longer side of a picture that is kept, enough to read a scanned page. */
const MAX_SIDE = 2500;

const BEGINS: [HrDocumentType, Buffer][] = [
  ['PDF', Buffer.from('%PDF-')],
  ['JPEG', Buffer.from([0xff, 0xd8, 0xff])],
  ['PNG', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
];
/** The entry for the password in the last part of a PDF, which is never encrypted itself. */
const LOCKED_PDF = /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/;

export const CONTENT_TYPES = { PDF: 'application/pdf', JPEG: 'image/jpeg', PNG: 'image/png' } as const satisfies Record<HrDocumentType, string>;
const ENDINGS = { PDF: 'pdf', JPEG: 'jpg', PNG: 'png' } as const satisfies Record<HrDocumentType, string>;

export const chooseFile = () => badDocument('Choose a PDF, JPEG or PNG file.');
export const fileTooLarge = () => badDocument('This file is larger than 5 MB. Choose a smaller one.');

/** By its first bytes: the name and the type that come with it say nothing. */
export function typeOf(file: Buffer): HrDocumentType {
  const found = BEGINS.find(([, begin]) => file.subarray(0, begin.length).equals(begin));
  if (!found) throw chooseFile();
  return found[0];
}

/** What is kept: a PDF as it came, a picture drawn again. */
export async function keptOf(file: Buffer, type: HrDocumentType): Promise<Buffer> {
  if (type === 'PDF') {
    if (LOCKED_PDF.test(file.toString('latin1'))) throw badDocument('This PDF is protected with a password. Save it without one and choose it again.');
    return file;
  }
  try {
    return await inDrawingTurn(() => redraw(file, type, MAX_SIDE));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isFaultOfServer(message)) throw error;
    throw badDocument(isTooManyPixels(message) ? 'This picture has more than 25 megapixels. Choose a smaller one.' : 'This picture is damaged. Choose another file.');
  }
}

/** What the seal of the key is bound to, so the key of another file does not open. */
export const documentKeyName = (fileId: string) => `hr-document:${fileId}`;

/** For saving it. Without the title or a name, because this can stand in the list of downloads of a shared computer. */
export const downloadName = (kind: HrDocumentKind, type: HrDocumentType) => `${kind.toLowerCase().replaceAll('_', '-')}.${ENDINGS[type]}`;
