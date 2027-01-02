/** The scanner for papers that comes with the phone: it finds the edges of a page, straightens it, and takes several. */
import { CameraView } from 'expo-camera';
import { File } from 'expo-file-system';
import { PHOTO_WORDS } from '@/lib/assistant-words';
import { usablePhoto, type LocalPhoto } from '@/lib/chat-photos';
import { dropPhotos } from '@/lib/paper-files';
import { clearPhotoTags, PHOTO_NOT_CLEARED } from '@/lib/photo-tags';
import type { PickedPhotos } from '@/lib/pick-photos';

/** It has not run on this phone, so it is not offered again until the app starts anew. */
let hasFailed = false;
export const canScan = (): boolean => !hasFailed && CameraView.isDocumentScannerAvailable;

/** Scans up to `most` pages. The scanner knows no limit, so the ones after them are left out. `largest`: what the server takes, in bytes. It never throws. */
export async function scanPaper({ most, largest }: { most: number; largest: number }): Promise<PickedPhotos> {
  let uris: string[];
  try {
    // Null: the person went back.
    uris = (await CameraView.scanDocumentAsync())?.pages ?? [];
  } catch {
    hasFailed = true;
    return { photos: [], problem: PHOTO_WORDS.noScanner };
  }
  const photos: LocalPhoto[] = [];
  const leftOut: LocalPhoto[] = [];
  let problem: string | null = uris.length > most ? PHOTO_WORDS.onlyFirst(most) : null;
  for (const uri of uris) {
    const page: LocalPhoto = { uri, name: 'photo.jpg', type: 'image/jpeg' };
    const isOver = photos.length >= most;
    const checked = isOver ? null : usablePhoto({ uri, mimeType: page.type, fileSize: sizeOf(uri) }, largest);
    if (checked && 'photo' in checked) {
      // One at a time, to hold only one in memory.
      const cleared = await clearPhotoTags(uri, page.name);
      if (cleared) {
        photos.push({ ...checked.photo, ...cleared });
        continue;
      }
      problem = PHOTO_NOT_CLEARED;
    } else if (checked) problem = checked.problem;
    leftOut.push(page);
  }
  dropPhotos(leftOut);
  return { photos, problem };
}

function sizeOf(uri: string): number {
  try {
    return new File(uri).size;
  } catch {
    return 0;
  }
}
