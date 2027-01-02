import { useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet } from '@/components/kit/Sheet';
import { Button, Input } from '@/components/ui';
import { PHOTO_WORDS } from '@/lib/assistant-words';
import { PHOTO_NOTE_MAX, type LocalPhoto, type PhotoLimits } from '@/lib/chat-photos';
import { pickPhotos, type PhotoSource } from '@/lib/pick-photos';
import { canScan, scanPaper } from '@/lib/scan-paper';
import { colors, radius, spacing } from '@/theme';

/** What became of a paper: it is kept on the phone and goes from there, or it stays in the sheet, with the reason where there is one. */
export type PaperHandedOver = { isKept: true } | { isKept: false; problem: string | null };

type Props = { visible: boolean; limits: PhotoLimits; onClose: () => void; onSend: (photos: LocalPhoto[], note: string) => Promise<PaperHandedOver> };

/**
 * Picks the pages of one paper, from the phone's scanner, the camera or the gallery, with an optional note. What is chosen stays here until the phone has
 * its own copy of it, also when the sheet is closed.
 */
export function PhotoSheet({ visible, limits, onClose, onSend }: Props) {
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** `adding`: while picked pages are made ready. Sending then would leave them behind. */
  const [busy, setBusy] = useState<'adding' | 'sending' | null>(null);
  /** A second tap can come before the buttons are off. */
  const isBusy = useRef(false);
  const isFull = photos.length >= limits.pages;
  const isOff = isFull || busy !== null;

  async function add(source: PhotoSource | 'scanner') {
    if (isBusy.current) return;
    isBusy.current = true;
    setProblem(null);
    // From the start: the picker is gone from the screen before it has handed its photos over.
    setBusy('adding');
    const wanted = { most: limits.pages - photos.length, largest: limits.bytesEach };
    const picked = await (source === 'scanner' ? scanPaper(wanted) : pickPhotos(source, wanted));
    isBusy.current = false;
    setBusy(null);
    setProblem(picked.problem);
    setPhotos((held) => [...held, ...picked.photos].slice(0, limits.pages));
  }

  async function send() {
    if (!photos.length || isBusy.current) return;
    isBusy.current = true;
    setBusy('sending');
    setProblem(null);
    const done = await onSend(photos, note);
    isBusy.current = false;
    setBusy(null);
    if (!done.isKept) return setProblem(done.problem);
    setPhotos([]);
    setNote('');
    onClose();
  }

  if (!visible) return null;
  return (
    <Sheet
      title={PHOTO_WORDS.title}
      subtitle={PHOTO_WORDS.hint(limits.pages)}
      busy={busy !== null}
      problem={problem ?? undefined}
      onClose={onClose}
      footer={
        <>
          <Button label={PHOTO_WORDS.close} variant="ghost" fullWidth={false} disabled={busy !== null} onPress={onClose} />
          <Button label={PHOTO_WORDS.send} fullWidth={false} loading={busy !== null} disabled={!photos.length || busy !== null} onPress={() => void send()} />
        </>
      }
    >
      {photos.length ? (
        <View style={styles.thumbs}>
          {photos.map((photo, i) => (
            <View key={`${photo.uri}-${i}`}>
              <Image source={{ uri: photo.uri }} style={styles.thumb} accessibilityLabel={PHOTO_WORDS.page(i + 1)} />
              <Pressable
                onPress={() => setPhotos((held) => held.filter((_, at) => at !== i))}
                disabled={busy !== null}
                hitSlop={12}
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
      {canScan() ? <Button label={PHOTO_WORDS.scan} icon="scan-outline" variant={photos.length ? 'secondary' : 'primary'} disabled={isOff} onPress={() => void add('scanner')} /> : null}
      <Button label={PHOTO_WORDS.take} icon="camera-outline" variant="secondary" disabled={isOff} onPress={() => void add('camera')} />
      <Button label={PHOTO_WORDS.choose} icon="images-outline" variant="secondary" disabled={isOff} onPress={() => void add('gallery')} />
      <Input value={note} onChangeText={setNote} placeholder={PHOTO_WORDS.note} accessibilityLabel={PHOTO_WORDS.note} maxLength={PHOTO_NOTE_MAX} editable={busy !== 'sending'} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, paddingTop: spacing.sm },
  thumb: { width: 72, height: 72, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  remove: { position: 'absolute', top: -6, right: -6, width: 24, height: 24, borderRadius: radius.full, backgroundColor: colors.dangerSolid, alignItems: 'center', justifyContent: 'center' },
});
