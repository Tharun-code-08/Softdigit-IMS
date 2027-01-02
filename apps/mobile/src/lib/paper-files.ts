/** The pages of papers for Ask AI on the phone's disk: one folder for each paper, where the phone never clears up by itself (rules in lib/paper-box). */
import { Directory, File, Paths } from 'expo-file-system';
import { PAPER_WORDS } from '@/lib/assistant-words';
import { pageName, type LocalPhoto } from '@/lib/chat-photos';
import type { Paper, PaperFiles, PaperPage } from '@/lib/paper-box';

const FOLDER = 'papers';
/** Where the scanner of the phone puts its pages, below the app's cache. */
const SCANS = 'DocumentScanner';

const folderOf = (key: string): Directory => new Directory(Paths.document, FOLDER, key);

function remove(entry: File | Directory): void {
  try {
    if (entry.exists) entry.delete();
  } catch {
    // In use: it goes at the next start of the app.
  }
}

export const paperFiles: PaperFiles = {
  async keep(key, photos) {
    const folder = folderOf(key);
    remove(folder);
    try {
      folder.create({ intermediates: true });
      const pages: PaperPage[] = [];
      for (let index = 0; index < photos.length; index += 1) {
        const photo = photos[index];
        const copy = new File(folder, pageName(photo, index, photos.length));
        await new File(photo.uri).copy(copy);
        if (copy.size === 0) throw new Error('The page is empty.');
        pages.push({ name: pageName(photo, index, photos.length), type: photo.type, size: copy.size });
      }
      return pages;
    } catch (cause) {
      // The words of the phone's own parts are for nobody.
      throw new Error(PAPER_WORDS.notKept, { cause });
    }
  },
  remove: (key) => remove(folderOf(key)),
  folders() {
    try {
      const all = new Directory(Paths.document, FOLDER);
      return all.exists ? all.list().map(({ name }) => name) : [];
    } catch {
      return [];
    }
  },
};

/** The pages, to be shown or sent. */
export const pagesOf = ({ key, pages }: Pick<Paper, 'key' | 'pages'>): LocalPhoto[] => pages.map(({ name, type, size }) => ({ uri: new File(folderOf(key), name).uri, name, type, size }));

/** Whether all of it is still on the phone. */
export function isWhole({ key, pages }: Pick<Paper, 'key' | 'pages'>): boolean {
  try {
    return pages.every(({ name }) => new File(folderOf(key), name).exists);
  } catch {
    return false;
  }
}

/** What was picked, once the paper has its own copies. */
export const dropPhotos = (photos: readonly LocalPhoto[]): void => photos.forEach(({ uri }) => remove(new File(uri)));
/** Scanned pages that were left behind when the app was closed. Only as the app starts: later the sheet can still need them. */
export const removeScans = (): void => remove(new Directory(Paths.cache, SCANS));
