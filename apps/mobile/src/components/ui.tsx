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
import { colors as themeColors } from '@/theme';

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
        <ActivityIndicator color={variant === 'secondary' ? colors.text : '#fff'} />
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

export function Badge({ label, tone = 'default' }: { label: string; tone?: 'default' | 'success' | 'warning' | 'danger' | 'info' | 'primary' }) {
  return (
    <View
      style={[
        styles.badge,
        tone === 'success' && styles.badgeSuccess,
        tone === 'warning' && styles.badgeWarning,
        tone === 'danger' && styles.badgeDanger,
        tone === 'info' && styles.badgeInfo,
        tone === 'primary' && styles.badgePrimary,
      ]}
    >
      <Text style={styles.badgeText}>{label}</Text>
    </View>
  );
}

export function EmptyState({ message, icon }: { message: string; icon?: keyof typeof Ionicons.glyphMap }) {
  return (
    <View style={styles.empty}>
      {icon ? <Ionicons name={icon} size={40} color={colors.muted} style={{ marginBottom: 8 }} /> : null}
      <Muted>{message}</Muted>
    </View>
  );
}

export function KpiTile({ label, value }: { label: string; value: string | number }) {
  return (
    <View style={styles.kpi}>
      <Muted>{label}</Muted>
      {/* One line, shrinking to fit: long amounts wrapped mid-number on small screens. */}
      <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
        {value}
      </Text>
    </View>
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
        {subtitle ? <Muted>{subtitle}</Muted> : null}
      </View>
      {right}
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
  screen: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 12,
  },
  title: { fontSize: 22, fontWeight: '700', color: colors.text, marginBottom: 4 },
  // Top margin separates a section heading from whatever sits above it (chips, hints, fields).
  subtitle: { fontSize: 16, fontWeight: '600', color: colors.text, marginTop: 12, marginBottom: 8 },
  muted: { fontSize: 14, color: colors.muted },
  button: {
    backgroundColor: colors.primary,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    // Comfortable touch target (accessibility guidance: at least 44-48dp).
    minHeight: 48,
    marginTop: 8,
  },
  buttonSecondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border },
  buttonDanger: { backgroundColor: colors.danger },
  buttonSm: { paddingVertical: 8, paddingHorizontal: 12, marginTop: 0, minHeight: 44 },
  buttonLg: { paddingVertical: 16, paddingHorizontal: 20 },
  buttonDisabled: { opacity: 0.5 },
  buttonPressed: { opacity: 0.85 },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  buttonTextSm: { fontSize: 14 },
  buttonTextSecondary: { color: colors.text },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    backgroundColor: '#fff',
    color: colors.text,
    marginBottom: 12,
  },
  inputFocused: { borderColor: colors.primary, borderWidth: 1.5 },
  inputError: { borderColor: colors.danger },
  field: { marginBottom: 12 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.text, marginBottom: 4 },
  fieldHint: { fontSize: 12, color: colors.muted, marginTop: 4 },
  fieldError: { fontSize: 12, color: colors.danger, marginTop: 4 },
  revealButton: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 48, alignItems: 'center', justifyContent: 'center' },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#e2e8f0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  badgeSuccess: { backgroundColor: colors.successLight },
  badgeWarning: { backgroundColor: colors.warningLight },
  badgeDanger: { backgroundColor: colors.dangerLight },
  badgeInfo: { backgroundColor: colors.infoLight },
  badgePrimary: { backgroundColor: colors.primaryLight },
  badgeText: { fontSize: 12, fontWeight: '600', color: colors.text },
  empty: { padding: 24, alignItems: 'center' },
  kpi: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: colors.card,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  kpiValue: { fontSize: 20, fontWeight: '700', color: colors.text, marginTop: 4 },
  rowWrap: {
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingVertical: 12,
    paddingHorizontal: 4,
  },
  rowPressed: { backgroundColor: '#f1f5f9' },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowLeft: { marginRight: 12 },
  rowMain: { flex: 1 },
  rowTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
});
