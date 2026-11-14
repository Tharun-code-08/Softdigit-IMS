import * as React from 'react';
import { forwardRef } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors as themeColors, radius, spacing, typography } from '@/theme';

export const colors = themeColors;

export function Screen({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[styles.screen, style]}>{children}</View>
    </SafeAreaView>
  );
}

/**
 * Wrap a form's ScrollView in this so the focused field stays above the
 * on-screen keyboard. Android draws edge-to-edge here, so the system no
 * longer resizes the window for the keyboard.
 *
 * React Native's KeyboardAvoidingView is not used: after a Modal (the barcode
 * scanner) opens and closes the keyboard in its own window, the view under it
 * never receives the hide event and stays padded. This version takes the
 * keyboard height from the same events but re-checks the real keyboard state
 * whenever `resetKey` changes, so callers pass their modal's open flag.
 */
export function KeyboardAvoider({ children, resetKey }: { children: React.ReactNode; resetKey?: unknown }) {
  const [padding, setPadding] = React.useState(0);

  React.useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (event) => setPadding(event.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setPadding(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  React.useEffect(() => {
    if (!Keyboard.isVisible()) setPadding(0);
  }, [resetKey]);

  return <View style={{ flex: 1, paddingBottom: padding }}>{children}</View>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Title({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.title, style]}>{children}</Text>;
}

export function Subtitle({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.subtitle, style]}>{children}</Text>;
}

export function Muted({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.muted, style]}>{children}</Text>;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled,
  loading,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  loading?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        size === 'sm' && styles.buttonSm,
        size === 'lg' && styles.buttonLg,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'danger' && styles.buttonDanger,
        (disabled || loading) && styles.buttonDisabled,
        pressed && !disabled && styles.buttonPressed,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'secondary' ? colors.text : colors.onPrimary} />
      ) : (
        <Text
          style={[
            styles.buttonText,
            size === 'sm' && styles.buttonTextSm,
            variant === 'secondary' && styles.buttonTextSecondary,
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export type InputProps = TextInputProps & {
  /** Shown above the field and kept while typing (a placeholder disappears). */
  label?: string;
  /** Helper text under the field. */
  hint?: string;
  /** Inline error under the field; also turns the border red. */
  error?: string | null;
  /** For passwords: an eye button that shows or hides the text. */
  secureToggle?: boolean;
};

export const Input = forwardRef<TextInput, InputProps>(function Input(
  { label, hint, error, style, onFocus, onBlur, secureToggle, ...props },
  ref,
) {
  const [focused, setFocused] = React.useState(false);
  const [revealed, setRevealed] = React.useState(false);
  const textField = (
    <TextInput
      ref={ref}
      {...props}
      secureTextEntry={secureToggle ? !revealed : props.secureTextEntry}
      accessibilityLabel={props.accessibilityLabel ?? label}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      style={[
        styles.input,
        focused && styles.inputFocused,
        error ? styles.inputError : null,
        (label || hint || error || secureToggle) && { marginBottom: 0 },
        secureToggle && { paddingRight: 48 },
        style,
      ]}
      placeholderTextColor={colors.muted}
    />
  );
  const field = secureToggle ? (
    <View style={!label && !hint && !error ? styles.field : null}>
      {textField}
      <Pressable
        onPress={() => setRevealed((v) => !v)}
        style={styles.revealButton}
        accessibilityRole="button"
        accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
      >
        <Ionicons name={revealed ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
      </Pressable>
    </View>
  ) : (
    textField
  );
  if (!label && !hint && !error) return field;
  return (
    <View style={styles.field}>
      {label ? <Text style={styles.fieldLabel}>{label}</Text> : null}
      {field}
      {error ? (
        <Text style={styles.fieldError} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.fieldHint}>{hint}</Text>
      ) : null}
    </View>
  );
});

export type Tone = 'default' | 'success' | 'warning' | 'danger' | 'info' | 'primary';

/** Background and foreground colours for a tone, shared by badges, tiles and icons. */
export const toneColors: Record<Tone, { bg: string; fg: string }> = {
  default: { bg: colors.borderLight, fg: colors.textSecondary },
  success: { bg: colors.successLight, fg: colors.success },
  warning: { bg: colors.warningLight, fg: colors.warning },
  danger: { bg: colors.dangerLight, fg: colors.danger },
  info: { bg: colors.infoLight, fg: colors.info },
  primary: { bg: colors.primaryLight, fg: colors.primaryText },
};

export function Badge({ label, tone = 'default' }: { label: string; tone?: Tone }) {
  const t = toneColors[tone];
  return (
    <View style={[styles.badge, { backgroundColor: t.bg }]}>
      <Text style={[styles.badgeText, { color: t.fg }]}>{label}</Text>
    </View>
  );
}

/** Icon in a tinted circle; the same visual language for tiles, rows and empty states. */
export function IconCircle({
  name,
  tone = 'primary',
  size = 40,
}: {
  name: keyof typeof Ionicons.glyphMap;
  tone?: Tone;
  size?: number;
}) {
  const t = toneColors[tone];
  return (
    <View
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center' }}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Ionicons name={name} size={Math.round(size * 0.5)} color={t.fg} />
    </View>
  );
}

export function EmptyState({
  message,
  icon = 'file-tray-outline',
  title,
  actionLabel,
  onAction,
}: {
  message: string;
  icon?: keyof typeof Ionicons.glyphMap;
  title?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.empty}>
      <IconCircle name={icon} tone="default" size={64} />
      {title ? <Text style={styles.emptyTitle}>{title}</Text> : null}
      <Text style={styles.emptyMessage}>{message}</Text>
      {actionLabel && onAction ? (
        <View style={styles.emptyAction}>
          <Button label={actionLabel} variant="secondary" size="sm" onPress={onAction} />
        </View>
      ) : null}
    </View>
  );
}

export function KpiTile({
  label,
  value,
  icon,
  tone = 'primary',
  caption,
  onPress,
}: {
  label: string;
  value: string | number;
  icon?: keyof typeof Ionicons.glyphMap;
  tone?: Tone;
  caption?: string;
  onPress?: () => void;
}) {
  const body = (
    <>
      <View style={styles.kpiHeader}>
        {icon ? <IconCircle name={icon} tone={tone} size={32} /> : null}
        <Text style={styles.kpiLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
      {/* One line, shrinking to fit: long amounts wrapped mid-number on small screens. */}
      <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
        {value}
      </Text>
      {caption ? (
        <Text style={[styles.kpiCaption, tone !== 'primary' && tone !== 'default' && { color: toneColors[tone].fg }]} numberOfLines={1}>
          {caption}
        </Text>
      ) : null}
    </>
  );
  if (!onPress) return <View style={styles.kpi}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.kpi, pressed && styles.kpiPressed]}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}${caption ? `, ${caption}` : ''}`}
    >
      {body}
    </Pressable>
  );
}

export const ListRow = forwardRef<
  View,
  {
    title: string;
    subtitle?: string;
    left?: React.ReactNode;
    right?: React.ReactNode;
    onPress?: () => void;
  }
>(function ListRow({ title, subtitle, left, right, onPress }, ref) {
  const content = (
    <View style={styles.row}>
      {left ? <View style={styles.rowLeft}>{left}</View> : null}
      <View style={styles.rowMain}>
        <Text style={styles.rowTitle}>{title}</Text>
        {subtitle ? <Text style={styles.rowSubtitle}>{subtitle}</Text> : null}
      </View>
      {right ? <View style={styles.rowRight}>{right}</View> : null}
      {/* A chevron says the row opens something. */}
      {onPress ? <Ionicons name="chevron-forward" size={18} color={colors.muted} style={styles.rowChevron} /> : null}
    </View>
  );
  if (onPress) {
    return (
      <Pressable
        ref={ref}
        onPress={onPress}
        style={({ pressed }) => [styles.rowWrap, pressed && styles.rowPressed]}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <View ref={ref} style={styles.rowWrap}>
      {content}
    </View>
  );
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: spacing.base },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.base,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  title: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text, marginBottom: spacing.xs, letterSpacing: -0.2 },
  // Top margin separates a section heading from whatever sits above it (chips, hints, fields).
  subtitle: { fontSize: 17, fontWeight: '600', color: colors.text, marginTop: spacing.md, marginBottom: spacing.sm },
  muted: { fontSize: 14, lineHeight: 20, color: colors.muted },
  button: {
    backgroundColor: colors.primary,
    paddingVertical: 12,
    paddingHorizontal: spacing.base,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    // Comfortable touch target (accessibility guidance: at least 44-48dp).
    minHeight: 50,
    marginTop: spacing.sm,
  },
  buttonSecondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  buttonDanger: { backgroundColor: colors.dangerSolid },
  buttonSm: { paddingVertical: 8, paddingHorizontal: spacing.md, marginTop: 0, minHeight: 44 },
  buttonLg: { paddingVertical: spacing.base, paddingHorizontal: spacing.lg, minHeight: 56 },
  buttonDisabled: { opacity: 0.5 },
  buttonPressed: { opacity: 0.9, transform: [{ scale: 0.98 }] },
  buttonText: { color: colors.onPrimary, fontWeight: '600', fontSize: typography.size.md },
  buttonTextSm: { fontSize: 14 },
  buttonTextSecondary: { color: colors.text },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    minHeight: 48,
    fontSize: typography.size.md,
    backgroundColor: colors.card,
    color: colors.text,
    marginBottom: spacing.md,
  },
  inputFocused: { borderColor: colors.primary, borderWidth: 1.5 },
  inputError: { borderColor: colors.danger },
  field: { marginBottom: spacing.md },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  fieldHint: { fontSize: 12, color: colors.muted, marginTop: spacing.xs },
  fieldError: { fontSize: 12, color: colors.danger, marginTop: spacing.xs },
  revealButton: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 48, alignItems: 'center', justifyContent: 'center' },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  badgeText: { fontSize: 12, fontWeight: '700', letterSpacing: 0.3 },
  empty: { paddingVertical: spacing['2xl'], paddingHorizontal: spacing.xl, alignItems: 'center' },
  emptyTitle: { fontSize: typography.size.lg, fontWeight: '600', color: colors.text, marginTop: spacing.base, textAlign: 'center' },
  emptyMessage: { fontSize: 14, lineHeight: 20, color: colors.muted, marginTop: spacing.sm, textAlign: 'center', maxWidth: 300 },
  emptyAction: { marginTop: spacing.base, minWidth: 160 },
  kpi: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  kpiPressed: { backgroundColor: colors.pressed, transform: [{ scale: 0.98 }] },
  kpiHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  kpiLabel: { flex: 1, fontSize: 13, fontWeight: '500', color: colors.muted },
  kpiValue: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text, marginTop: 10, letterSpacing: -0.3 },
  kpiCaption: { fontSize: 12, color: colors.muted, marginTop: 2 },
  rowWrap: {
    backgroundColor: colors.card,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingVertical: 14,
    paddingHorizontal: spacing.md,
  },
  rowPressed: { backgroundColor: colors.pressed },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowLeft: { marginRight: spacing.md },
  rowMain: { flex: 1 },
  rowRight: { marginLeft: spacing.sm },
  rowChevron: { marginLeft: spacing.xs },
  rowTitle: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  rowSubtitle: { fontSize: 14, lineHeight: 20, color: colors.muted, marginTop: 2 },
});
