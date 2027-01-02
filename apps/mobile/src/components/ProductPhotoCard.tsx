import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { Buttons, Section } from '@/components/kit/Parts';
import { ProblemText } from '@/components/ProblemText';
import { ProductImage } from '@/components/ProductImage';
import { Button, IconButton, Muted } from '@/components/ui';
import { useProductPhoto } from '@/hooks/use-product-photo';
import type { Product } from '@/hooks/use-products';
import { uploadAssetUrl } from '@/lib/asset-url';
import { colors, radius, spacing } from '@/theme';

const SIDE = 96;

/** The photo of a product: a tap shows it on the whole screen, and who may change products can replace it. */
export function ProductPhotoCard({ product, canChange }: { product: Product; canChange: boolean }) {
  const photo = useProductPhoto(product.id);
  const [isOpen, setOpen] = useState(false);
  const saved = uploadAssetUrl(product.imageUrl ?? product.thumbnailUrl);
  // A photo that is still on its way is shown from the phone.
  const shown = photo.waiting?.photo.uri ?? saved;
  return (
    <Section>
      <View style={styles.row}>
        {shown ? (
          <Pressable onPress={() => setOpen(true)} accessibilityRole="imagebutton" accessibilityLabel={`The photo of ${product.description}`} accessibilityHint="Shows it on the whole screen">
            <Image source={{ uri: shown }} accessible={false} style={[styles.picture, photo.waiting ? styles.waiting : null]} resizeMode="cover" />
          </Pressable>
        ) : <ProductImage category={product.category} size={SIDE} radius={radius.lg} />}
        <View style={styles.words}>
          {photo.isSending ? (
            <View style={styles.sending} accessibilityLiveRegion="polite">
              <ActivityIndicator color={colors.primary} />
              <Muted>Sending the photo…</Muted>
            </View>
          ) : photo.problem ? <ProblemText>{photo.waiting ? `The photo was not sent. ${photo.problem}` : photo.problem}</ProblemText> : null}
          {canChange && !photo.isSending ? (
            <Buttons>
              {photo.waiting ? <Button label="Try again" size="sm" fullWidth={false} onPress={photo.sendAgain} /> : null}
              <Button label={shown ? 'Replace photo' : 'Add a photo'} icon="camera-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => void photo.pick(shown ? 'Replace the photo' : 'Add a photo')} disabled={photo.isBusy} />
              {photo.waiting ? <Button label="Leave it" variant="ghost" size="sm" fullWidth={false} onPress={photo.giveUp} /> : saved ? <Button label="Remove" variant="ghost" size="sm" fullWidth={false} onPress={() => void photo.remove()} disabled={photo.isBusy} /> : null}
            </Buttons>
          ) : null}
        </View>
      </View>
      {isOpen && shown ? <WholeScreen uri={shown} about={product.description} onClose={() => setOpen(false)} /> : null}
    </Section>
  );
}

function WholeScreen({ uri, about, onClose }: { uri: string; about: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <AppModal animationType="fade" onRequestClose={onClose}>
      <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.bar}><IconButton icon="close" accessibilityLabel="Close" onPress={onClose} /></View>
        <Image source={{ uri }} style={styles.whole} resizeMode="contain" accessibilityLabel={`The photo of ${about}`} />
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  // With large text the buttons go below the picture.
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md },
  picture: { width: SIDE, height: SIDE, borderRadius: radius.lg, backgroundColor: colors.borderLight },
  waiting: { opacity: 0.6 },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160, gap: spacing.sm },
  sending: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  screen: { flex: 1, backgroundColor: colors.bg },
  bar: { flexDirection: 'row', justifyContent: 'flex-end', padding: spacing.sm },
  whole: { flex: 1, width: '100%' },
});
