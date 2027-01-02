/** What other apps share with this one. The only file that reads it from expo-sharing, whose part for this is still marked as experimental. Rules in lib/shared-files. */
import { File } from 'expo-file-system';
import { clearSharedPayloads, getResolvedSharedPayloadsAsync, getSharedPayloads, type ResolvedSharePayload } from 'expo-sharing';
import { PHOTO_WORDS, SHARE_WORDS } from '@/lib/assistant-words';
import type { LocalPhoto, PhotoLimits } from '@/lib/chat-photos';
import { clearPhotoTags } from '@/lib/photo-tags';
import type { PickedPhotos } from '@/lib/pick-photos';
import { fileAddress, MOST_AT_ONCE, refusedShare, sharedPhoto, shareId } from '@/lib/shared-files';
import { useArrivalStore } from '@/store/arrivalStore';

/** Which share the phone holds for the app, or null. Nothing is copied yet. */
export function sharedNow(): string | null {
  try {
    return shareId(getSharedPayloads(), useArrivalStore.getState().arrivals);
  } catch {
    return null;
  }
}

/** Forgets what was shared, and deletes the copies of it. */
export function dropShare(): void {
  try {
    clearSharedPayloads();
  } catch {
    // A phone that cannot receive anything has nothing to forget.
  }
}

/** The pictures that were shared, each as a copy of the app's own without the tags of the camera. It never throws. */
export async function readShare({ pages, bytesEach }: PhotoLimits): Promise<PickedPhotos> {
  let shared: ResolvedSharePayload[];
  try {
    const given = getSharedPayloads();
    const refused = refusedShare(given);
    if (refused) return { photos: [], problem: refused };
    // All of them would be copied.
    if (given.length > MOST_AT_ONCE) return { photos: [], problem: SHARE_WORDS.tooMany(pages) };
    shared = await getResolvedSharedPayloadsAsync();
  } catch {
    return { photos: [], problem: SHARE_WORDS.notOpened };
  }
  const photos: LocalPhoto[] = [];
  let problem: string | null = shared.length === 0 ? SHARE_WORDS.notOpened : shared.length > pages ? PHOTO_WORDS.onlyFirst(pages) : null;
  for (const { contentUri, contentMimeType } of shared.slice(0, pages)) {
    const uri = contentUri ?? '';
    const checked = sharedPhoto({ uri, mime: contentMimeType, size: sizeOf(uri) }, bytesEach);
    if ('problem' in checked) {
      problem = checked.problem;
      continue;
    }
    // One at a time, to hold only one in memory.
    const cleared = await clearPhotoTags(checked.photo.uri, checked.photo.name);
    if (cleared) photos.push({ ...checked.photo, ...cleared });
    // Called a JPG by the other app, and something else by its bytes.
    else problem = SHARE_WORDS.otherKind;
  }
  return { photos, problem };
}

/** 0 when nothing is there: the library names a file also when it could not copy it. */
function sizeOf(uri: string): number {
  try {
    const file = new File(fileAddress(uri));
    return file.exists ? file.size : 0;
  } catch {
    return 0;
  }
}
