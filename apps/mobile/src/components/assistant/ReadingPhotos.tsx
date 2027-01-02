import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { Button, IconButton } from '@/components/ui';
import { readingPhotoPath, useReadingPhoto } from '@/hooks/use-assistant';
import { getApiErrorMessage } from '@/lib/api-error';
import { CARD_WORDS, PHOTO_WORDS, REVIEW_WORDS } from '@/lib/assistant-words';
import type { ReadingPage } from '@/lib/chat-photos';
import { downloadAndSharePdf } from '@/lib/pdf-download';
import { colors, radius, spacing, typography } from '@/theme';

function Thumb({ page, number, onPress }: { page: ReadingPage; number: number; onPress: () => void }) {
  const photo = useReadingPhoto(page.reading, page.index);
  return (
    <Pressable onPress={onPress} style={styles.thumb} accessibilityRole="imagebutton" accessibilityLabel={PHOTO_WORDS.open(number)}>
      {photo.data?.uri ? (
        <Image source={{ uri: photo.data.uri }} style={styles.picture} accessible={false} />
      ) : photo.isPending ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <Ionicons name={photo.data ? 'document-outline' : 'image-outline'} size={24} color={colors.muted} />
      )}
    </Pressable>
  );
}

/** Small pictures of the pages a reply was read from; a tap opens them full size. */
export function PageThumbs({ pages, onOpen }: { pages: ReadingPage[]; onOpen: (at: number) => void }) {
  return (
    <View style={styles.thumbs}>
      {pages.map((page, i) => (
        <Thumb key={`${page.reading}-${page.index}`} page={page} number={i + 1} onPress={() => onOpen(i)} />
      ))}
    </View>
  );
}

function FullPage({ page }: { page: ReadingPage }) {
  const photo = useReadingPhoto(page.reading, page.index);
  const [sharing, setSharing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function openPdf() {
    setSharing(true);
    setProblem(null);
    try {
      await downloadAndSharePdf(readingPhotoPath(page.reading, page.index), `paper-${page.reading}-${page.index + 1}.pdf`);
    } catch (err) {
      // Said on the page: a message under this viewer would not be seen.
      setProblem(getApiErrorMessage(err, CARD_WORDS.shareFailed));
    } finally {
      setSharing(false);
    }
  }

  if (photo.data?.uri) return <Image source={{ uri: photo.data.uri }} style={styles.full} resizeMode="contain" accessibilityLabel={REVIEW_WORDS.photoTitle} />;
  return (
    <View style={styles.middle}>
      {photo.isPending ? (
        <ActivityIndicator color={colors.primary} />
      ) : photo.data ? (
        <>
          <Text style={styles.words}>{REVIEW_WORDS.pdfPage}</Text>
          <Button label={CARD_WORDS.share} icon="share-outline" fullWidth={false} loading={sharing} onPress={() => void openPdf()} />
          {problem ? (
            <Text style={styles.words} accessibilityRole="alert">
              {problem}
            </Text>
          ) : null}
        </>
      ) : (
        <Text style={styles.words}>{REVIEW_WORDS.photoGone}</Text>
      )}
    </View>
  );
}

function Viewer({ pages, start, onClose }: { pages: ReadingPage[]; start: number; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [at, setAt] = useState(start);
  const page = pages[Math.min(at, pages.length - 1)];
  return (
    <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.bar}>
        <Text style={styles.title} accessibilityRole="header">
          {pages.length > 1 ? REVIEW_WORDS.page(at + 1, pages.length) : REVIEW_WORDS.photoTitle}
        </Text>
        <IconButton icon="close" accessibilityLabel={REVIEW_WORDS.close} onPress={onClose} />
      </View>
      {page ? <FullPage key={`${page.reading}-${page.index}`} page={page} /> : null}
      {pages.length > 1 ? (
        <View style={styles.bar}>
          <IconButton icon="chevron-back" accessibilityLabel={REVIEW_WORDS.previousPage} onPress={() => setAt((n) => Math.max(0, n - 1))} />
          <IconButton icon="chevron-forward" accessibilityLabel={REVIEW_WORDS.nextPage} onPress={() => setAt((n) => Math.min(pages.length - 1, n + 1))} />
        </View>
      ) : null}
    </View>
  );
}

/** The paper, page by page. `start` is the page to open on; null keeps it shut. */
export function PhotoViewer({ pages, start, onClose }: { pages: ReadingPage[]; start: number | null; onClose: () => void }) {
  const open = start !== null && pages.length > 0;
  return (
    <AppModal visible={open} animationType="fade" onRequestClose={onClose}>
      {open && start !== null ? <Viewer pages={pages} start={start} onClose={onClose} /> : null}
    </AppModal>
  );
}

const styles = StyleSheet.create({
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  thumb: { width: 64, height: 64, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.cardAlt, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  picture: { width: '100%', height: '100%' },
  viewer: { flex: 1, backgroundColor: colors.bg },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.base, paddingVertical: spacing.sm },
  title: { color: colors.text, fontSize: typography.size.md, fontWeight: typography.weight.semibold },
  full: { flex: 1, width: '100%' },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.base },
  words: { color: colors.text, fontSize: typography.size.base, textAlign: 'center' },
});
