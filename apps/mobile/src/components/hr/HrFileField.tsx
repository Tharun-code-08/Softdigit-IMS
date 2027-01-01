import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { HrButtons } from '@/components/hr/HrParts';
import { Button } from '@/components/ui';
import type { useHrScan } from '@/hooks/use-hr-scan';
import type { PickedFile } from '@/lib/hr/pick-file';
import { colors, radius, spacing, typography } from '@/theme';

type Source = { label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void };

/** The file that was picked, and the ways to pick one. An Excel file has one way, which is `choose` of hooks/use-hr-import. */
export function HrFileBox({ label, file, hint, error, busy = false, sources }: { label: string; file: PickedFile | null; hint?: string; error?: string; busy?: boolean; sources: readonly Source[] }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {file ? (
        <View style={styles.file} accessible>
          <Ionicons name="document-attach-outline" size={20} color={colors.primary} />
          <Text style={styles.name}>{file.label}</Text>
        </View>
      ) : null}
      <HrButtons>
        {sources.map(({ label: way, icon, onPress }) => <Button key={way} label={way} icon={icon} variant="secondary" size="sm" fullWidth={false} disabled={busy} onPress={onPress} />)}
      </HrButtons>
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** The scan of a paper. It is sent with `formWith` (lib/hr/pick-file). */
export function HrScanField({ label = 'File', scan: { file, picking, error, takePhoto, choosePhoto, choosePdf }, disabled = false }: { label?: string; scan: ReturnType<typeof useHrScan>; disabled?: boolean }) {
  return (
    <HrFileBox
      label={label}
      file={file}
      hint="PDF, JPEG or PNG, up to 5 MB."
      error={error}
      busy={picking || disabled}
      sources={[
        { label: 'Take a photo', icon: 'camera-outline', onPress: takePhoto },
        { label: 'Choose a photo', icon: 'images-outline', onPress: choosePhoto },
        { label: 'Choose a PDF', icon: 'document-outline', onPress: choosePdf },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs, marginBottom: spacing.md },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.text },
  file: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.primaryLight },
  name: { flex: 1, fontSize: typography.size.base, fontWeight: '600', color: colors.text },
  hint: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted },
  error: { fontSize: typography.size.xs, color: colors.danger },
});
