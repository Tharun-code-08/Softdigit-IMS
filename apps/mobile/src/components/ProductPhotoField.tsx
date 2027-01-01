import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Button, Muted } from '@/components/ui';
import { askForPhoto } from '@/hooks/use-product-photo';
import type { LocalPhoto } from '@/lib/chat-photos';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * The photo of a product that is not saved yet. The page holds it beside the form and sends it once the product is there, so that a
 * photo that fails never makes the product a second time. It is not part of a draft.
 */
export function ProductPhotoField({ photo, onChange, disabled = false }: { photo: LocalPhoto | null; onChange: (photo: LocalPhoto | null) => void; disabled?: boolean }) {
  const [isPicking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function pick() {
    setPicking(true);
    const picked = await askForPhoto(photo ? 'Replace the photo' : 'Add a photo');
    setPicking(false);
    setProblem(picked.problem);
    if (picked.photo) onChange(picked.photo);
  }

  return (
    <View style={styles.field}>
      <View style={styles.row}>
        {photo ? <Image source={{ uri: photo.uri }} style={styles.picture} accessibilityLabel="The photo of this product" /> : null}
        <Button label={photo ? 'Replace photo' : 'Add a photo'} icon="camera-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => void pick()} loading={isPicking} disabled={disabled} />
        {photo ? <Button label="Remove" variant="ghost" size="sm" fullWidth={false} onPress={() => onChange(null)} disabled={disabled || isPicking} /> : null}
      </View>
      {problem ? <Muted style={styles.wrong}>{problem}</Muted> : photo ? <Muted>It is sent once the product is saved.</Muted> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs, marginBottom: spacing.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  picture: { width: 72, height: 72, borderRadius: radius.md, backgroundColor: colors.borderLight },
  wrong: { color: colors.danger, fontSize: typography.size.sm },
});
