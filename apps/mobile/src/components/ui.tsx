import * as React from 'react';
import { forwardRef } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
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
  type TextInputInstance,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMarkedSpot } from '@/components/kit/MarkedSpots';
import { colors as themeColors, radius, spacing, typography } from '@/theme';

export const colors = themeColors;

/** Set inside a screen that already makes room for the keyboard, so that nothing pads twice. */
const KeyboardRoom = React.createContext(false);

/**
 * A page's outer view.
 *
 * With `footer` (forms and document pages) the main action stays at the bottom of the screen, above
 * the keyboard and Android's navigation bar, while the content scrolls behind it: pass the content's
 * ScrollView as children and the button (with any message about it) as `footer`.
 */
export function Screen({
  children,
  style,
  footer,
  resetKey,
  aboveTabBar,
  isBare = false,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  footer?: React.ReactNode;
  /** The page sits above a tab bar, which already clears the navigation bar. */
  aboveTabBar?: boolean;
  /** The page has neither a bar on top nor tabs, such as the sign-in: it keeps clear of the clock and of the navigation bar of the phone itself. */
  isBare?: boolean;
  /** The open flag of a modal that takes the keyboard (the scanner): see KeyboardAvoider. */
  resetKey?: unknown;
}) {
  const insets = useSafeAreaInsets();
  if (footer === undefined) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={[styles.screen, style, isBare && Platform.OS === 'android' && { paddingTop: insets.top + spacing.sm, paddingBottom: insets.bottom + spacing.sm }]}>{children}</View>
      </SafeAreaView>
    );
  }
  // The safe area view does nothing on Android; on iOS it has already kept clear of the bottom.
  const below = Platform.OS === 'android' && !aboveTabBar ? insets.bottom : 0;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoider resetKey={resetKey}>
        <KeyboardRoom.Provider value>
          <View style={[styles.screen, styles.aboveFooter, style]}>{children}</View>
          {footer ? <View style={[styles.footer, { paddingBottom: spacing.md + below }]}>{footer}</View> : null}
        </KeyboardRoom.Provider>
      </KeyboardAvoider>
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
  const handled = React.useContext(KeyboardRoom);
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

  return <View style={{ flex: 1, paddingBottom: handled ? 0 : padding }}>{children}</View>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Title({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.title, style]} accessibilityRole="header">{children}</Text>;
}

export function Subtitle({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.subtitle, style]} accessibilityRole="header">{children}</Text>;
}

export function Muted({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.muted, style]}>{children}</Text>;
}

/**
 * Buttons, one per role:
 * - primary: the main action on a screen (filled indigo)
 * - secondary: equally useful, less prominent (outlined)
 * - ghost: lightweight or navigational ("View details")
 * - danger: delete, cancel or irreversible (filled red)
 * Height 48 (44 for sm, which takes a tap just beside it too), radius 8, 15/600 text, optional leading icon.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  disabled,
  loading,
  fullWidth = true,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: keyof typeof Ionicons.glyphMap;
  disabled?: boolean;
  loading?: boolean;
  /** false sizes the button to its content (for toolbars and headers). */
  fullWidth?: boolean;
  accessibilityLabel?: string;
}) {
  const fg =
    variant === 'primary' || variant === 'danger'
      ? colors.onPrimary
      : variant === 'ghost'
        ? colors.primaryText
        : colors.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      hitSlop={2}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      style={({ pressed }) => [
        styles.button,
        !fullWidth && styles.buttonInline,
        size === 'sm' && styles.buttonSm,
        size === 'lg' && styles.buttonLg,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'ghost' && styles.buttonGhost,
        variant === 'danger' && styles.buttonDanger,
        (disabled || loading) && styles.buttonDisabled,
        pressed && !disabled && (variant === 'ghost' ? styles.buttonGhostPressed : styles.buttonPressed),
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.buttonInner}>
          {icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
          <Text style={[styles.buttonText, size === 'sm' && styles.buttonTextSm, { color: fg }]}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

/** Square 44dp icon button for compact actions (search, filter, scan, more). */
export function IconButton({
  icon,
  onPress,
  accessibilityLabel,
  variant = 'outlined',
  badge,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  accessibilityLabel: string;
  variant?: 'outlined' | 'plain';
  badge?: number;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${accessibilityLabel}, ${badge} new` : accessibilityLabel}
      style={({ pressed }) => [styles.iconButton, variant === 'plain' && styles.iconButtonPlain, pressed && styles.iconButtonPressed]}
    >
      <Ionicons name={icon} size={20} color={colors.text} />
      {badge ? (
        <View style={styles.iconBadge}>
          <Text style={styles.iconBadgeText} maxFontSizeMultiplier={typography.most.chip}>{badge > 99 ? '99+' : badge}</Text>
        </View>
      ) : null}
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

export const Input = forwardRef<TextInputInstance, InputProps>(function Input(
  { label, hint, error, style, onFocus, onBlur, secureToggle, ...props },
  ref,
) {
  const [focused, setFocused] = React.useState(false);
  const [revealed, setRevealed] = React.useState(false);
  const spot = useMarkedSpot(Boolean(error));
  const textField = (
    <TextInput
      ref={ref}
      // Once the eye shows a password it is a normal field to the keyboard, which would capitalise and correct it.
      {...(secureToggle ? ({ autoCapitalize: 'none', autoCorrect: false, spellCheck: false } as const) : null)}
      {...props}
      secureTextEntry={secureToggle ? !revealed : props.secureTextEntry}
      // A hint goes away with the first letter. Where there is nothing else, it is the name.
      accessibilityLabel={props.accessibilityLabel ?? label ?? props.placeholder?.replace(/…$/, '')}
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
    <View ref={spot} collapsable={false} style={styles.field}>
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
      <Text style={[styles.badgeText, { color: t.fg }]} maxFontSizeMultiplier={typography.most.chip}>{label}</Text>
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
      {title ? <Text style={styles.emptyTitle} accessibilityRole="header">{title}</Text> : null}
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
  spoken,
  icon,
  tone = 'primary',
  caption,
  onPress,
}: {
  label: string;
  value: string | number;
  /** What a screen reader says in place of a short value: the full amount (`shortRupees` in lib/kit/rupees). */
  spoken?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  tone?: Tone;
  caption?: string;
  onPress?: () => void;
}) {
  const body = (
    <>
      <View style={styles.kpiHeader}>
        {icon ? <IconCircle name={icon} tone={tone} size={32} /> : null}
        {/* Two lines: in one, large text cuts off what the number is about. */}
        <Text style={styles.kpiLabel} numberOfLines={2}>
          {label}
        </Text>
      </View>
      {/* One line, shrinking to fit: long amounts wrapped mid-number on small screens. */}
      <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} accessibilityLabel={spoken}>
        {value}
      </Text>
      {caption ? (
        <Text style={[styles.kpiCaption, tone !== 'primary' && tone !== 'default' && { color: toneColors[tone].fg }]}>
          {caption}
        </Text>
      ) : null}
    </>
  );
  const words = `${label}: ${spoken ?? value}${caption ? `, ${caption}` : ''}`;
  if (!onPress) return <View style={styles.kpi} accessible accessibilityLabel={words}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.kpi, pressed && styles.kpiPressed]}
      accessibilityRole="button"
      accessibilityLabel={words}
    >
      {body}
    </Pressable>
  );
}

export const ListRow = forwardRef<
  React.ComponentRef<typeof View>,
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
        // No label: the reader then says the title, the subtitle and what stands on the right, such as how many wait.
        accessibilityRole="button"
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
  aboveFooter: { paddingBottom: 0 },
  footer: {
    gap: spacing.xs,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
    backgroundColor: colors.card,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.base,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  title: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text, marginBottom: spacing.xs },
  // Top margin separates a section heading from whatever sits above it (chips, hints, fields).
  subtitle: { fontSize: typography.size.lg, fontWeight: '600', color: colors.text, marginTop: spacing.md, marginBottom: spacing.sm },
  muted: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted },
  button: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xs,
    minHeight: 48,
    marginTop: spacing.sm,
  },
  buttonInline: { alignSelf: 'flex-start', marginTop: 0 },
  buttonInner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  buttonSecondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  buttonGhost: { backgroundColor: 'transparent', paddingHorizontal: spacing.md },
  buttonGhostPressed: { backgroundColor: colors.primaryLight },
  buttonDanger: { backgroundColor: colors.dangerSolid },
  buttonSm: { paddingHorizontal: spacing.base, marginTop: 0, minHeight: 44 },
  buttonLg: { minHeight: 52 },
  buttonDisabled: { opacity: 0.5 },
  buttonPressed: { opacity: 0.88 },
  // With large text it goes on in the next line, beside the icon.
  buttonText: { flexShrink: 1, textAlign: 'center', fontWeight: '600', fontSize: typography.size.md },
  buttonTextSm: { fontSize: typography.size.base },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButtonPlain: { borderWidth: 0, backgroundColor: 'transparent' },
  iconButtonPressed: { backgroundColor: colors.pressed },
  iconBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: 18,
    minHeight: 18,
    borderRadius: radius.full,
    paddingHorizontal: 4,
    backgroundColor: colors.dangerSolid,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadgeText: { color: colors.onPrimary, fontSize: typography.size.xs, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderColor: colors.fieldBorder,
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
  fieldLabel: { fontSize: typography.size.sm, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  fieldHint: { fontSize: typography.size.xs, color: colors.muted, marginTop: spacing.xs },
  fieldError: { fontSize: typography.size.xs, color: colors.danger, marginTop: spacing.xs },
  revealButton: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 48, alignItems: 'center', justifyContent: 'center' },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  badgeText: { fontSize: typography.size.xs, fontWeight: '700', letterSpacing: 0.3 },
  empty: { paddingVertical: spacing['2xl'], paddingHorizontal: spacing.xl, alignItems: 'center' },
  emptyTitle: { fontSize: typography.size.lg, fontWeight: '600', color: colors.text, marginTop: spacing.base, textAlign: 'center' },
  emptyMessage: { fontSize: typography.size.base, lineHeight: 20, color: colors.muted, marginTop: spacing.sm, textAlign: 'center', maxWidth: 300 },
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
  kpiLabel: { flex: 1, fontSize: typography.size.sm, fontWeight: '500', color: colors.muted },
  kpiValue: { fontSize: typography.size['3xl'], fontWeight: '700', color: colors.text, marginTop: spacing.sm, letterSpacing: -0.3 },
  kpiCaption: { fontSize: typography.size.xs, color: colors.muted, marginTop: 2 },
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
  rowSubtitle: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted, marginTop: 2 },
});
