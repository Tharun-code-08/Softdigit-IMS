import { BadRequestException } from '@nestjs/common';

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_FILES = 10;
const MAX_NAME = 200;

const REFUSED_ENDINGS = new Set(
  ('exe msi msp bat cmd com scr pif scf ps1 psm1 vbs vbe js mjs jse wsf wsh wsc jnlp sh jar apk app dmg deb rpm dll sys lnk reg hta msc cpl ' +
    'html htm xhtml xht shtml mht mhtml svg svgz php py rb pl').split(' '),
);

/** First bytes of programs and scripts, whatever the file is called. */
const PROGRAM_STARTS = [
  [0x4d, 0x5a], // Windows
  [0x7f, 0x45, 0x4c, 0x46], // Linux
  [0x23, 0x21], // #!
  [0xfe, 0xed, 0xfa, 0xce], // Mac, and Java for CAFEBABE
  [0xfe, 0xed, 0xfa, 0xcf],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe],
].map((bytes) => Buffer.from(bytes));

export type FilePreview = 'image' | 'pdf' | null;

/** The name to keep and to give back on download: no folders, no characters that change how it reads. */
export function safeFileName(name: string): string {
  const base = name
    .split(/[\\/]/)
    .pop()!
    // Control characters, quotes and the marks that reverse the reading order.
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed here
    .replace(/[\u0000-\u001f\u007f"\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim();
  if (!base.replace(/[.\s]/g, '')) return 'file';
  if (base.length <= MAX_NAME) return base;
  const ending = /\.[^.]{1,20}$/.exec(base)?.[0] ?? '';
  return base.slice(0, MAX_NAME - ending.length) + ending;
}

export function refusedName(name: string): boolean {
  // Windows ignores trailing dots and spaces, so "setup.exe." still runs. Cut off one by one: a pattern anchored
  // at the end takes seconds on a name made to slow it.
  let end = name.length;
  while (end > 0 && /[.\s]/.test(name[end - 1])) end -= 1;
  const trimmed = name.slice(0, end).toLowerCase();
  const dot = trimmed.lastIndexOf('.');
  return dot >= 0 && REFUSED_ENDINGS.has(trimmed.slice(dot + 1));
}

/** The type the first bytes show. Only these are previewed; everything else is a plain download. */
function sniff(content: Buffer): { contentType: string; preview: FilePreview } {
  if (content.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { contentType: 'image/jpeg', preview: 'image' };
  if (content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { contentType: 'image/png', preview: 'image' };
  if (content.toString('ascii', 0, 4) === 'RIFF' && content.toString('ascii', 8, 12) === 'WEBP')
    return { contentType: 'image/webp', preview: 'image' };
  if (content.toString('ascii', 0, 5) === '%PDF-') return { contentType: 'application/pdf', preview: 'pdf' };
  return { contentType: 'application/octet-stream', preview: null };
}

export function refusedType(): BadRequestException {
  return new BadRequestException({ code: 'FILE_TYPE_REFUSED', message: 'Programs, scripts, HTML and SVG files cannot be attached.' });
}

/** Refuses a file that may not be attached; otherwise says what it is. */
export function classifyFile(content: Buffer, name: string): { contentType: string; preview: FilePreview } {
  if (content.length === 0) throw new BadRequestException({ code: 'EMPTY_FILE', message: 'This file is empty.' });
  if (content.length > MAX_FILE_BYTES)
    throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'A file can be up to 15 MB.' });
  if (refusedName(name) || PROGRAM_STARTS.some((start) => content.subarray(0, start.length).equals(start))) throw refusedType();
  return sniff(content);
}
