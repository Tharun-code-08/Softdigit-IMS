import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** The files that can be read, each with its content. */
const h = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return h.files.has(this.uri);
    }
    async base64() {
      const content = h.files.get(this.uri);
      if (content === undefined) throw new Error('No such file');
      return content;
    }
  },
  Paths: { cache: 'cache' },
}));
vi.mock('expo-image-picker', () => ({}));

import { formWith, type PickedFile } from './pick-file';
import { saveEnd } from './save-problem';

/** The form of the phone keeps each part as it was given. */
class PhoneForm {
  parts: [string, unknown][] = [];
  append(name: string, value: unknown) {
    this.parts.push([name, value]);
  }
}
const partsOf = async (file: PickedFile, fields?: Record<string, string | undefined>) => ((await formWith(file, fields)) as unknown as PhoneForm).parts;

const pdf: PickedFile = { uri: 'content://store/1', name: 'document.pdf', type: 'application/pdf', label: 'PDF file, 1 KB', isCopy: false };
const photo: PickedFile = { uri: 'file:///cache/ImagePicker/1.jpg', name: 'photo.jpg', type: 'image/jpeg', label: 'Photo, 1 KB', isCopy: true };

beforeEach(() => {
  vi.stubGlobal('FormData', PhoneForm);
  h.files.clear();
});
afterEach(() => vi.unstubAllGlobals());

it('a file of the person is sent as its content, after the fields that have a value', async () => {
  h.files.set(pdf.uri, 'JVBERi0xLjc=');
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
    expect((error as Error).message).toBe('The file is not there any more. Choose it again.');
    expect(saveEnd(error)).toBe('REFUSED');
  }
});
