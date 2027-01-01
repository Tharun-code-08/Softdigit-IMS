import { File } from 'expo-file-system';
import { stripJpegMetadata, stripPngMetadata } from '@/lib/image-metadata';

export const PHOTO_NOT_CLEARED = 'The location details could not be removed from that photo, so it was not added. Try again, or choose another.';

/**
 * Takes the camera's tags, location among them, out of a picked photo, in the app's own copy of it, and gives the name
 * and type to send it under: both go by the bytes, which the picker's own do not always match. Null when the tags could
 * not be taken out: the photo is then not to be sent. The file is held in memory whole, so call it for one photo at a
 * time.
 */
export async function clearPhotoTags(uri: string, name: string): Promise<{ name: string; type: 'image/jpeg' | 'image/png' } | null> {
  try {
    const file = new File(uri);
    const held = await file.bytes();
    const jpeg = stripJpegMetadata(held);
    const clean = jpeg === held ? stripPngMetadata(held) : jpeg;
    if (clean === held) return null;
    await file.write(clean);
    const stem = name.replace(/\.[^.]*$/, '');
    return jpeg === held ? { name: `${stem}.png`, type: 'image/png' } : { name: `${stem}.jpg`, type: 'image/jpeg' };
  } catch {
    return null;
  }
}
