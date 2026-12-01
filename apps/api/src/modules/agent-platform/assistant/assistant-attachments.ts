import { BadRequestException } from '@nestjs/common';
import { detectKind, FileRejectedError, parseSpreadsheet } from '@/modules/data-import/file-inspection';
import type { AiAttachment } from '../ai/provider/ai-provider.interface';

/** Files one message may carry. */
export const MAX_ASSISTANT_FILES = 5;
/** Largest single file the assistant accepts (images, PDFs, spreadsheets). */
export const MAX_ASSISTANT_FILE_BYTES = 10 * 1024 * 1024;
/** Images above this are refused: Claude reads up to ~5 MB per image. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Rows read from each sheet, and characters of text kept per file. */
const MAX_SHEET_ROWS = 500;
const MAX_TEXT_CHARS = 60_000;

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export type IncomingFile = { originalname: string; mimetype: string; buffer: Buffer; size: number };

function extension(name: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(name);
  return match ? match[1].toLowerCase() : '';
}

/** A file name safe to show the model: no paths, quotes or control characters, kept short. */
function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f"<>]/g, '').slice(0, 80) || 'file';
}

function cap(text: string): string {
  return text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS)}\n… (cut off: the file is longer than the assistant reads at once)` : text;
}

/** A sheet as tab-separated lines, header first, with a note when rows were cut off. */
function sheetText(name: string, rows: string[][]): string {
  const lines = rows.map((row) => row.map((cell) => String(cell ?? '').replace(/[\t\r\n]+/g, ' ').trim()).join('\t'));
  const note = rows.length >= MAX_SHEET_ROWS ? `\n… (only the first ${MAX_SHEET_ROWS} rows were read)` : '';
  return `Sheet "${name}" (${rows.length} rows, tab-separated, first row is usually the header):\n${lines.join('\n')}${note}`;
}

/**
 * Turns the files sent with an assistant message into attachments for the AI:
 * - images (PNG, JPEG, WebP, GIF) and PDFs are passed on for the model to read;
 * - spreadsheets (.xlsx, .xls, .csv) are read with the import parser (macros, external
 *   links and zip bombs are refused) and passed as text, up to 500 rows per sheet;
 * - .txt files are passed as text.
 * Anything else, or too big, is refused with a message the user can act on.
 */
export function toAttachments(files: IncomingFile[]): AiAttachment[] {
  if (files.length > MAX_ASSISTANT_FILES) {
    throw new BadRequestException(`Send up to ${MAX_ASSISTANT_FILES} files at a time.`);
  }
  return files.map((file) => {
    const name = cleanName(file.originalname);
    const ext = extension(name);
    const mime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (!file.buffer?.length) throw new BadRequestException(`"${name}" is empty.`);
    if (file.size > MAX_ASSISTANT_FILE_BYTES) {
      throw new BadRequestException(`"${name}" is larger than ${MAX_ASSISTANT_FILE_BYTES / (1024 * 1024)} MB.`);
    }

    if (IMAGE_TYPES.has(mime)) {
      if (file.size > MAX_IMAGE_BYTES) throw new BadRequestException(`The image "${name}" is larger than 5 MB.`);
      return { kind: 'image', name, mediaType: mime as 'image/png', data: file.buffer.toString('base64') };
    }
    if (mime === 'application/pdf' || ext === 'pdf') {
      if (!file.buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
        throw new BadRequestException(`"${name}" is not a real PDF file.`);
      }
      return { kind: 'pdf', name, data: file.buffer.toString('base64') };
    }
    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
      try {
        const kind = detectKind(name, mime || 'application/octet-stream', file.buffer);
        const sheets = parseSpreadsheet(kind, file.buffer, MAX_SHEET_ROWS).filter((sheet) => sheet.rows.length > 0);
        if (sheets.length === 0) throw new BadRequestException(`"${name}" has no rows.`);
        return { kind: 'text', name, text: cap(sheets.map((sheet) => sheetText(sheet.name, sheet.rows)).join('\n\n')) };
      } catch (err) {
        if (err instanceof FileRejectedError) throw new BadRequestException(`"${name}": ${err.message}`);
        throw err;
      }
    }
    if (ext === 'txt' || mime === 'text/plain') {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(file.buffer);
      return { kind: 'text', name, text: cap(text) };
    }
    throw new BadRequestException(`"${name}" is not a supported file. Send an Excel or CSV sheet, a photo (PNG, JPEG, WebP), a PDF or a .txt file.`);
  });
}
