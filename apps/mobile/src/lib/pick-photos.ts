import * as ImagePicker from 'expo-image-picker';
import { PHOTO_WORDS } from '@/lib/assistant-words';
import { usablePhoto, type LocalPhoto } from '@/lib/chat-photos';
import { clearPhotoTags, PHOTO_NOT_CLEARED } from '@/lib/photo-tags';

const OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, exif: false };

export type PhotoSource = 'camera' | 'gallery';
/** `problem`: why one of them, or all, could not be taken. Both empty: the person went back. */
export type PickedPhotos = { photos: LocalPhoto[]; problem: string | null };

/**
 * Takes a photo, or lets the person choose up to `most` of them, and takes out what the camera wrote beside the picture, such as
 * the place. `largest`: what the server takes, in bytes. It never throws.
 */
export async function pickPhotos(from: PhotoSource, { most = 1, largest }: { most?: number; largest?: number } = {}): Promise<PickedPhotos> {
  const photos: LocalPhoto[] = [];
  let problem: string | null = null;
  try {
    const permission = from === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) return { photos, problem: from === 'camera' ? PHOTO_WORDS.cameraDenied : PHOTO_WORDS.galleryDenied };
    const result =
      from === 'camera'
        ? await ImagePicker.launchCameraAsync(OPTIONS)
        : await ImagePicker.launchImageLibraryAsync(most > 1 ? { ...OPTIONS, allowsMultipleSelection: true, selectionLimit: most } : OPTIONS);
    if (result.canceled) return { photos, problem };
    for (const asset of result.assets.slice(0, most)) {
      const checked = usablePhoto(asset, largest);
      if ('problem' in checked) {
        problem = checked.problem;
        continue;
      }
      // One at a time, to hold only one in memory.
      const cleared = await clearPhotoTags(checked.photo.uri, checked.photo.name);
      if (cleared) photos.push({ ...checked.photo, ...cleared });
      else problem = PHOTO_NOT_CLEARED;
    }
    return { photos, problem };
  } catch {
    return { photos, problem: PHOTO_WORDS.pickFailed };
  }
}
