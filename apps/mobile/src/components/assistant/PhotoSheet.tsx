import { useState } from 'react';
import { Image, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { Button, Input, Muted } from '@/components/ui';
import { PHOTO_WORDS } from '@/lib/assistant-words';
import { MAX_PHOTOS, PHOTO_NOTE_MAX, usablePhoto, type LocalPhoto } from '@/lib/chat-photos';
import { clearPhotoTags, PHOTO_NOT_CLEARED } from '@/lib/photo-tags';
import { colors, radius, spacing, typography } from '@/theme';

const OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, exif: false };

/**
 * Picks the pages of one paper, from the camera or the gallery, with an optional note. What is chosen is kept until it
 * is sent, also when the sheet is closed. `onSend` says why it could not start, or null when it did.
 */
export function PhotoSheet({ visible, onClose, onSend }: { visible: boolean; onClose: () => void; onSend: (photos: LocalPhoto[], note: string) => string | null }) {
  const insets = useSafeAreaInsets();
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  // While picked photos are made ready: sending then would leave them behind.
  const [adding, setAdding] = useState(false);
  const full = photos.length >= MAX_PHOTOS;

  async function add(source: 'camera' | 'gallery') {
    setProblem(null);
    // From the start: the picker is gone from the screen before it has handed its photos over.
    setAdding(true);
    try {
      const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setProblem(source === 'camera' ? PHOTO_WORDS.cameraDenied : PHOTO_WORDS.galleryDenied);
        return;
      }
      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync(OPTIONS)
          : await ImagePicker.launchImageLibraryAsync({ ...OPTIONS, allowsMultipleSelection: true, selectionLimit: MAX_PHOTOS - photos.length });
      if (result.canceled) return;
      const picked: LocalPhoto[] = [];
      for (const asset of result.assets) {
        const checked = usablePhoto(asset);
        if ('problem' in checked) {
          setProblem(checked.problem);
          continue;
        }
        // One at a time, to hold only one in memory.
        const cleared = await clearPhotoTags(checked.photo.uri, checked.photo.name);
        if (cleared) picked.push({ ...checked.photo, ...cleared });
        else setProblem(PHOTO_NOT_CLEARED);
      }
      setPhotos((held) => [...held, ...picked].slice(0, MAX_PHOTOS));
    } catch {
      setProblem(PHOTO_WORDS.pickFailed);
    } finally {
      setAdding(false);
    }
  }

  function send() {
    if (!photos.length) return;
    const refused = onSend(photos, note);
    if (refused) {
      setProblem(refused);
      return;
    }
    setPhotos([]);
    setNote('');
    setProblem(null);
    onClose();
  }

  return (
    <AppModal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={PHOTO_WORDS.close} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.base }]} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={styles.title} accessibilityRole="header">
              {PHOTO_WORDS.title}
            </Text>
            <Muted>{PHOTO_WORDS.hint(MAX_PHOTOS)}</Muted>
            {photos.length ? (
              <View style={styles.thumbs}>
                {photos.map((photo, i) => (
                  <View key={`${photo.uri}-${i}`}>
                    <Image source={{ uri: photo.uri }} style={styles.thumb} />
                    <Pressable
                      onPress={() => setPhotos((held) => held.filter((_, at) => at !== i))}
                      hitSlop={10}
                      style={styles.remove}
                      accessibilityRole="button"
                      accessibilityLabel={PHOTO_WORDS.remove(i + 1)}
                    >
                      <Ionicons name="close" size={16} color={colors.onPrimary} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
            {problem ? (
              <Text style={styles.problem} accessibilityRole="alert">
                {problem}
              </Text>
            ) : null}
            <Button label={PHOTO_WORDS.take} icon="camera-outline" variant="secondary" disabled={full || adding} onPress={() => void add('camera')} />
            <Button label={PHOTO_WORDS.choose} icon="images-outline" variant="secondary" disabled={full || adding} onPress={() => void add('gallery')} />
            <Input value={note} onChangeText={setNote} placeholder={PHOTO_WORDS.note} accessibilityLabel={PHOTO_WORDS.note} maxLength={PHOTO_NOTE_MAX} />
            <Button label={PHOTO_WORDS.send} loading={adding} disabled={!photos.length || adding} onPress={send} />
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: { maxHeight: '85%', backgroundColor: colors.card, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  content: { padding: spacing.base, gap: spacing.sm },
  title: { color: colors.text, fontSize: typography.size.lg, fontWeight: typography.weight.semibold },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  thumb: { width: 72, height: 72, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  remove: { position: 'absolute', top: -6, right: -6, width: 24, height: 24, borderRadius: radius.full, backgroundColor: colors.dangerSolid, alignItems: 'center', justifyContent: 'center' },
  problem: { color: colors.danger, fontSize: typography.size.sm },
});
