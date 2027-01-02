import { useMemo, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Words } from '@/components/kit/Parts';
import { Sheet, SheetText } from '@/components/kit/Sheet';
import { Button } from '@/components/ui';
import { pictureUri, type AppFile } from '@/lib/files/file-kinds';
import { colors, radius, spacing } from '@/theme';

/** A picture from the memory, never from a file. `uri`: a data address. `about`: what a screen reader says of it. */
export function Picture({ uri, title, about }: { uri: string; title?: string; about: string }) {
  return (
    <View style={styles.picture}>
      {title ? <Words tone="strong">{title}</Words> : null}
      <Image source={{ uri }} style={styles.image} resizeMode="contain" accessibilityLabel={about} />
    </View>
  );
}

/** A picture in a window of its own, such as the photo with a comment. It is gone when the window closes. */
export function PictureSheet({ title, note, file, onClose, children }: {
  title: string;
  /** Such as that opening it was recorded. */
  note?: string;
  file: AppFile;
  onClose: () => void;
  /** Over the picture. */
  children?: ReactNode;
}) {
  const uri = useMemo(() => pictureUri(file), [file]);
  return (
    <Sheet title={title} onClose={onClose} footer={<Button label="Close" size="sm" onPress={onClose} />}>
      {children}
      <Picture uri={uri} about={title} />
      {note ? <SheetText>{note}</SheetText> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  picture: { gap: spacing.xs },
  image: { width: '100%', height: 340, borderRadius: radius.md, backgroundColor: colors.borderLight },
});
