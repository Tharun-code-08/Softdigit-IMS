import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  /** What lies on the phone: each path with its content. */
  files: new Map<string, string>(),
  /** What the phone answers when somebody picks a file: its path, or null when they went back. */
  picked: null as string | null,
  /** An online store does not know how large a file is before it was read. */
  knownSize: true,
  photo: null as string | null,
  clearsTags: true,
}));

vi.mock('expo-file-system', () => {
  // Each letter is one byte.
  const bytesOf = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
  class Directory {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get exists() {
      return [...h.files.keys()].some((path) => path.startsWith(`${this.uri}/`));
    }
    create = () => undefined;
    delete = () => [...h.files.keys()].filter((path) => path.startsWith(`${this.uri}/`)).forEach((path) => h.files.delete(path));
  }
  class File {
    static pickFileAsync = async () => (h.picked === null ? { canceled: true, result: null } : { canceled: false, result: new File(h.picked) });
    uri: string;
    constructor(...parts: (string | Directory)[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get exists() {
      return h.files.has(this.uri);
    }
    get size() {
      return this.uri.startsWith('content:') && !h.knownSize ? 0 : (h.files.get(this.uri)?.length ?? 0);
    }
    private held() {
      const content = h.files.get(this.uri);
      if (content === undefined) throw new Error('No such file');
      return content;
    }
    base64 = async () => btoa(this.held());
    bytes = async () => bytesOf(this.held());
    copy = async (to: File) => void h.files.set(to.uri, this.held());
    delete = () => void h.files.delete(this.uri);
    open = () => ({ readBytes: async (length: number) => bytesOf(this.held().slice(0, length)), close: () => undefined });
  }
  return { Directory, File, FileMode: { ReadOnly: 'r' }, Paths: { cache: 'cache' } };
});
vi.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  launchCameraAsync: async () => ({ assets: h.photo === null ? null : [{ uri: h.photo }] }),
}));
vi.mock('@/lib/save-key', () => ({ newSaveKey: () => 'new-name' }));
vi.mock('@/lib/photo-tags', () => ({
  PHOTO_NOT_CLEARED: 'not cleared',
  clearPhotoTags: async (uri: string, name: string) => {
    h.files.set(uri, (h.files.get(uri) ?? '').replace('[place]', ''));
    return h.clearsTags ? { name: `${name}.jpg`, type: 'image/jpeg' } : null;
  },
}));

import { NotSentError } from '@/lib/errors';
import { paperRule } from './file-kinds';
import { dropPicked, formWith, pickPdf, pickPhoto, type PickedFile } from './pick-file';

/** The form of the phone keeps each part as it was given. */
class PhoneForm {
  parts: [string, unknown][] = [];
  append(name: string, value: unknown) {
    this.parts.push([name, value]);
  }
}
const partsOf = async (file: PickedFile, fields?: Record<string, string | undefined>) => ((await formWith(file, fields)) as unknown as PhoneForm).parts;

const PDF = 'content://store/1';
const PHOTO = 'file:///cache/ImagePicker/1.jpg';
/** Takes 20 bytes. */
const rule = { ...paperRule(1), most: 20 };
const pdf: PickedFile = { uri: PDF, name: 'document.pdf', type: 'application/pdf', size: 8, label: 'PDF file, 1 KB', isCopy: false };
const photo: PickedFile = { uri: PHOTO, name: 'photo.jpg', type: 'image/jpeg', size: 4, label: 'Photo, 1 KB', isCopy: true };

beforeEach(() => {
  vi.stubGlobal('FormData', PhoneForm);
  h.files.clear();
  Object.assign(h, { picked: PDF, knownSize: true, photo: PHOTO, clearsTags: true });
});
afterEach(() => vi.unstubAllGlobals());

describe('a PDF', () => {
  it('is read where it lies when no folder is named, and the file of the person stays', async () => {
    h.files.set(PDF, '%PDF-1.7');
    expect(await pickPdf({ rule })).toEqual({ file: pdf });
    dropPicked(pdf);
    expect([...h.files.keys()]).toEqual([PDF]);
  });

  it('is copied into the folder that is named, sent from there, and goes with its folder', async () => {
    h.files.set(PDF, '%PDF-1.7');
    const picked = await pickPdf({ rule, name: 'document-2', into: 'comment-files/picked' });
    const copy = 'cache/comment-files/picked/new-name/document-2.pdf';
    expect(picked).toMatchObject({ file: { uri: copy, name: 'document-2.pdf', size: 8, isCopy: true } });
    const { file } = picked as { file: PickedFile };
    expect(await partsOf(file)).toEqual([['file', { uri: copy, name: 'document-2.pdf', type: 'application/pdf' }]]);
    dropPicked(file);
    expect([...h.files.keys()]).toEqual([PDF]);
  });

  it('that is too large or something else leaves no copy behind, also when its size was not known before', async () => {
    h.knownSize = false;
    h.files.set(PDF, `%PDF-1.7${' '.repeat(20)}`);
    expect(await pickPdf({ rule, into: 'comment-files/picked' })).toEqual({ problem: rule.tooLarge });
    h.files.set(PDF, 'MZ');
    expect(await pickPdf({ rule, into: 'comment-files/picked' })).toEqual({ problem: rule.wrong });
    expect([...h.files.keys()]).toEqual([PDF]);
  });

  it('that cannot be read is said so, and going back says nothing', async () => {
    expect(await pickPdf({ rule, into: 'comment-files/picked' })).toEqual({ problem: 'This file could not be read. Choose it again.' });
    h.picked = null;
    expect(await pickPdf({ rule })).toBeNull();
  });
});

describe('a photo', () => {
  it('is the copy of the picker, without the place where it was taken, and as large as it is then', async () => {
    h.files.set(PHOTO, '\xff\xd8\xff\xe0[place]');
    expect(await pickPhoto('camera', { rule, name: 'photo-2' })).toEqual({ file: { uri: PHOTO, name: 'photo-2.jpg', type: 'image/jpeg', size: 4, label: 'Photo, 1 KB', isCopy: true } });
  });

  it('that is no photo, or keeps its place, goes at once', async () => {
    h.files.set(PHOTO, 'RIFF');
    expect(await pickPhoto('camera', { rule })).toEqual({ problem: rule.wrong });
    expect(h.files.size).toBe(0);
    h.clearsTags = false;
    h.files.set(PHOTO, '\xff\xd8\xff\xe0');
    expect(await pickPhoto('camera', { rule })).toEqual({ problem: 'not cleared' });
    expect(h.files.size).toBe(0);
  });
});

describe('what is sent', () => {
  it('a file of the person is sent as its content, after the fields that have a value', async () => {
    h.files.set(pdf.uri, '%PDF-1.7');
    expect(await partsOf(pdf, { kind: 'CONTRACT', endsOn: undefined })).toEqual([
      ['kind', 'CONTRACT'],
      ['file', { uri: 'data:application/pdf;base64,JVBERi0xLjc=', name: 'document.pdf', type: 'application/pdf' }],
    ]);
  });

  it('the app’s own copy of a photo is sent from where it is', async () => {
    h.files.set(photo.uri, '/9j/');
    expect(await partsOf(photo)).toEqual([['file', { uri: photo.uri, name: 'photo.jpg', type: 'image/jpeg' }]]);
  });

  it('a file that is gone is not sent, so nobody has to wonder whether it was saved', async () => {
    for (const file of [pdf, photo]) {
      const error = await formWith(file).catch((why: unknown) => why);
      expect(error).toBeInstanceOf(NotSentError);
      expect((error as Error).message).toBe('The file is not there any more. Choose it again.');
    }
  });
});
