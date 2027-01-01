import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  files: new Set<string>(),
  appState: 'active',
  listeners: new Set<(state: string) => void>(),
  canOpen: true,
  open: vi.fn(async (): Promise<void> => undefined),
  share: vi.fn(async (): Promise<void> => undefined),
  pick: vi.fn(async (): Promise<string> => 'Documents'),
  isFull: false,
}));

vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return h.appState;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      h.listeners.add(listener);
      return { remove: () => h.listeners.delete(listener) };
    },
  },
}));
vi.mock('expo-file-system', () => {
  const below = (path: string) => [...h.files].filter((file) => file.startsWith(`${path}/`));
  class Directory {
    static pickDirectoryAsync = async () => new Directory(await h.pick());
    path: string;
    constructor(...parts: string[]) {
      this.path = parts.join('/');
    }
    get exists() {
      return below(this.path).length > 0;
    }
    create = () => undefined;
    createFile = (name: string) => new File(this, name);
    delete = () => below(this.path).forEach((file) => h.files.delete(file));
  }
  class File {
    uri: string;
    constructor(folder: Directory, name: string) {
      this.uri = `${folder.path}/${name}`;
    }
    write = async () => {
      h.files.add(this.uri);
      if (h.isFull) throw new Error('No space left on device');
    };
    delete = () => void h.files.delete(this.uri);
    canPreview = async () => h.canOpen;
    preview = h.open;
  }
  return { Directory, File, Paths: { cache: 'cache' } };
});
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: h.share }));
vi.mock('@/lib/save-key', () => ({ newSaveKey: () => 'new-name' }));

import { openHrFile, saveHrFile, shareHrFile } from './share-file';
import { describeError } from '@/lib/errors';

const contract = { name: 'contract.pdf', mimeType: 'application/pdf', content: '%PDF-1.7' };
const MINUTE = 60_000;
/** The app goes to the back or comes to the front, and hears of it. */
function turns(state: 'active' | 'background') {
  h.appState = state;
  [...h.listeners].forEach((listener) => listener(state));
}

beforeEach(() => {
  vi.useFakeTimers();
  h.files.clear();
  h.listeners.clear();
  h.appState = 'active';
  h.canOpen = true;
  h.isFull = false;
  h.open.mockClear();
  h.share.mockClear();
});
afterEach(() => vi.useRealTimers());

it('a file stays while another app shows it, and goes a minute after the person is back', async () => {
  await openHrFile(contract);
  turns('background');
  vi.advanceTimersByTime(10 * MINUTE);
  expect(h.files.size).toBe(1);
  turns('active');
  expect(h.files.size).toBe(1);
  vi.advanceTimersByTime(MINUTE);
  expect(h.files.size).toBe(0);
  expect(h.listeners.size).toBe(0);
});

it('it goes too when the other app was in front before this one listened', async () => {
  h.open.mockImplementationOnce(async () => {
    h.appState = 'background';
  });
  await openHrFile(contract);
  turns('active');
  vi.advanceTimersByTime(MINUTE);
  expect(h.files.size).toBe(0);
});

it('a phone without an app for it shares the file, which goes a minute later', async () => {
  h.canOpen = false;
  await openHrFile(contract);
  expect(h.open).not.toHaveBeenCalled();
  expect(h.share).toHaveBeenCalledTimes(1);
  expect(h.files.size).toBe(1);
  vi.advanceTimersByTime(MINUTE);
  expect(h.files.size).toBe(0);
});

it('a file that somebody saves goes into their folder, and stays', async () => {
  expect(await saveHrFile(contract, () => true)).toBe(true);
  vi.advanceTimersByTime(10 * MINUTE);
  expect([...h.files]).toEqual(['Documents/contract.pdf']);
});

it('nothing is saved without a folder, or once the app was locked meanwhile', async () => {
  h.pick.mockRejectedValueOnce(Object.assign(new Error('The file picker was cancelled by the user'), { code: 'ERR_PICKER_CANCELLED' }));
  expect([await saveHrFile(contract, () => true), await saveHrFile(contract, () => false)]).toEqual([false, false]);
  expect(h.files.size).toBe(0);
});

it('no half of a file stays when the phone is full, and the page says its own sentence', async () => {
  h.isFull = true;
  const error = await saveHrFile(contract, () => true).catch((why: unknown) => why);
  expect(describeError(error, 'The file was not saved').message).toBe('The file was not saved');
  expect(h.files.size).toBe(0);
});

it('a file that could not be handed on goes at once, and the page says its own sentence', async () => {
  h.share.mockRejectedValueOnce(new Error('Failed to share the file: no such place'));
  const error = await shareHrFile(contract).catch((why: unknown) => why);
  expect(describeError(error, 'Could not get the template').message).toBe('Could not get the template');
  expect(h.files.size).toBe(0);
});
