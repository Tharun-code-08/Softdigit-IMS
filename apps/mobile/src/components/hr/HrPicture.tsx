import { useMemo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { HrNoScreenshots, HrText } from '@/components/hr/HrParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { pictureUri, type HrFile } from '@/lib/hr/file-kinds';
import { colors, radius, spacing } from '@/theme';

/** A picture of the staff from the memory, never from a file. `uri`: a data address. `about`: what a screen reader says of it. */
export function HrPicture({ uri, title, about }: { uri: string; title?: string; about: string }) {
  return (
    <View style={styles.picture}>
      {title ? <HrText tone="strong">{title}</HrText> : null}
      <Image source={{ uri }} style={styles.image} resizeMode="contain" accessibilityLabel={about} />
    </View>
  );
}

/** A picture that `open` of hooks/use-hr-files gave back. It is gone when the window closes. */
export function HrPictureSheet({ title, note, file, onClose }: { title: string; /** Such as that opening it was recorded. */ note?: string; file: HrFile; onClose: () => void }) {
  const uri = useMemo(() => pictureUri(file), [file]);
  return (
    <HrSheet title={title} onClose={onClose} footer={<Button label="Close" size="sm" onPress={onClose} />}>
      <HrNoScreenshots />
      <HrPicture uri={uri} about={title} />
      {note ? <HrSheetText>{note}</HrSheetText> : null}
    </HrSheet>
  );
}

const styles = StyleSheet.create({
  picture: { gap: spacing.xs },
  image: { width: '100%', height: 340, borderRadius: radius.md, backgroundColor: colors.borderLight },
});
