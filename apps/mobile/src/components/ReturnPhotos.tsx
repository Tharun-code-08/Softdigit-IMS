import { useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { confirmAction } from '@/components/ConfirmSheet';
import { Buttons, Section, Words } from '@/components/kit/Parts';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { addReturnPhoto, removeReturnPhoto, type SupplierReturn } from '@/hooks/use-supplier-returns';
import { uploadAssetUrl } from '@/lib/asset-url';
import { describeError } from '@/lib/errors';
import { STEP_OFFLINE } from '@/lib/kit/step-rules';
import { isOnline } from '@/lib/network';
import { classifySaveError } from '@/lib/save-once';
import { colors, radius, spacing } from '@/theme';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const TAKES = ['image/jpeg', 'image/png', 'image/webp'];
const NOT_KNOWN = 'No answer came back, so the photo may or may not be there. Pull down to look before you add it again.';

const idsOf = ({ images = [] }: SupplierReturn) => images.map(({ id }) => id);

/** The photos of the goods that go back. They go to the supplier with the email. */
export function ReturnPhotos({ record, isEditable, reread }: {
  record: SupplierReturn;
  isEditable: boolean;
  /** Reads the return anew and puts it on the page. Null when it is gone. */
  reread: () => Promise<SupplierReturn | null>;
}) {
  const { id, images = [] } = record;
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The state is drawn too late for a second quick tap.
  const isBusy = useRef(false);

  /** `isDone`: whether the return says so, when no answer has come back. */
  async function run(what: string, work: () => Promise<unknown>, isDone: (now: SupplierReturn) => boolean, done: string) {
    if (isBusy.current) return;
    if (!isOnline()) return setProblem(STEP_OFFLINE);
    isBusy.current = true;
    setBusy(what);
    setProblem(null);
    try {
      await work();
      await reread().catch(() => null);
      showToast(done);
    } catch (error) {
      const isOpen = classifySaveError(error, false).end === 'unknown';
      const now = isOpen ? await reread().catch(() => null) : null;
      if (now && isDone(now)) showToast(done);
      else setProblem(isOpen ? NOT_KNOWN : describeError(error).message);
    } finally {
      isBusy.current = false;
      setBusy(null);
    }
  }

  async function add(source: 'camera' | 'library') {
    setProblem(null);
    const { granted } = await (source === 'camera' ? ImagePicker.requestCameraPermissionsAsync() : ImagePicker.requestMediaLibraryPermissionsAsync());
    if (!granted) return setProblem(source === 'camera' ? 'Allow the camera in your phone’s settings to take photos.' : 'Allow photos in your phone’s settings to pick one.');
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, exif: false };
    const result = await (source === 'camera' ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options));
    const photo = result.canceled ? null : result.assets[0];
    if (!photo) return;
    if (photo.fileSize && photo.fileSize > MAX_PHOTO_BYTES) return setProblem('Photos must be 5 MB or smaller.');
    if (!TAKES.includes(photo.mimeType ?? 'image/jpeg')) return setProblem('Use a JPEG, PNG or WebP photo.');
    const before = idsOf(record);
    await run(source, () => addReturnPhoto(id, photo.uri, photo.fileName ?? 'return-photo'), (now) => idsOf(now).some((one) => !before.includes(one)), 'Photo added');
  }

  async function remove(imageId: string) {
    const isSure = await confirmAction({ title: 'Remove this photo?', message: 'It is taken off the return.', confirmLabel: 'Remove photo', cancelLabel: 'Keep it', tone: 'danger' });
    if (isSure) await run(imageId, () => removeReturnPhoto(id, imageId), (now) => !idsOf(now).includes(imageId), 'Photo removed');
  }

  return (
    <Section title={`Photos (${images.length})`}>
      {images.length === 0 ? <Words tone="muted">{isEditable ? 'No photos yet. They go to the supplier with the email.' : 'No photos.'}</Words> : null}
      <View style={styles.photos}>
        {images.map(({ id: imageId, publicUrl }, index) => {
          const uri = uploadAssetUrl(publicUrl);
          return uri ? (
            <View key={imageId} style={styles.one}>
              <Image source={{ uri }} style={styles.photo} accessibilityLabel={`Photo ${index + 1} of the goods`} />
              {isEditable ? <Button label="Remove" variant="ghost" size="sm" accessibilityLabel={`Remove photo ${index + 1}`} onPress={() => void remove(imageId)} loading={busy === imageId} disabled={busy !== null} /> : null}
            </View>
          ) : null;
        })}
      </View>
      {problem ? <Text style={styles.problem} accessibilityRole="alert">{problem}</Text> : null}
      {isEditable ? (
        <Buttons>
          <Button label="Take photo" icon="camera-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => void add('camera')} loading={busy === 'camera'} disabled={busy !== null} />
          <Button label="From gallery" icon="images-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => void add('library')} loading={busy === 'library'} disabled={busy !== null} />
        </Buttons>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  one: { minWidth: 96 },
  photo: { width: 96, height: 96, borderRadius: radius.md, backgroundColor: colors.bg },
  problem: { color: colors.danger },
});
