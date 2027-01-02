import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { ProblemText } from '@/components/ProblemText';
import { Button, Input, Muted } from '@/components/ui';
import { useSerialsInStock } from '@/hooks/use-serials';
import { addSerial, serialsNeeded } from '@/lib/serials';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * A line's serial numbers (mobile 3.4, V1). "in": new serials coming in (a receipt), scanned or typed. "out": serials
 * in stock at the shop (issues, transfers, sales, damage), ticked, scanned or typed; others are refused.
 */
export function SerialPicker({
  visible,
  onClose,
  label,
  quantity,
  mode,
  productId,
  shopId,
  value,
  onChange,
}: {
  visible: boolean;
  onClose: () => void;
  label: string;
  quantity: string | number;
  mode: 'in' | 'out';
  productId: string;
  shopId: string | undefined;
  value: string[];
  onChange: (serials: string[]) => void;
}) {
  const insets = useSafeAreaInsets();
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const needed = serialsNeeded(quantity);
  const stock = useSerialsInStock(productId, shopId, visible && mode === 'out');
  // Until the list has come (loading, offline, failed) nothing is refused here: the server checks.
  const inStock = useMemo(() => (mode === 'out' && stock.data ? new Set(stock.data) : undefined), [mode, stock.data]);

  function add(code: string) {
    const r = addSerial(value, code, needed, inStock);
    setProblem(r.problem);
    if (r.list !== value) onChange(r.list);
    return r.problem;
  }

  const choices = mode === 'out' ? (stock.data ?? []).filter((s) => !value.includes(s) && (!typed.trim() || s.toLowerCase().includes(typed.trim().toLowerCase()))).slice(0, 50) : [];

  return (
    <AppModal visible={visible} animationType="slide" transparent statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.base }]} accessibilityViewIsModal>
        <Text style={styles.title} accessibilityRole="header">{label}</Text>
        <Muted>{needed === null ? 'Enter a whole number of units first.' : `${value.length} of ${needed} serial${needed === 1 ? '' : 's'}`}</Muted>
        <View style={styles.row}>
          <View style={styles.grow}>
            <Input
              placeholder={mode === 'out' ? 'Type or search a serial' : 'Type a serial'}
              accessibilityLabel="Serial number"
              value={typed}
              onChangeText={setTyped}
              autoCapitalize="characters"
              autoCorrect={false}
              onSubmitEditing={() => {
                if (!add(typed)) setTyped('');
              }}
            />
          </View>
          <Button label="Add" size="sm" fullWidth={false} onPress={() => (!add(typed) ? setTyped('') : undefined)} />
        </View>
        <Button label="Scan serials" icon="barcode-outline" variant="secondary" onPress={() => setScanning(true)} disabled={needed === null} />
        {problem ? <ProblemText>{problem}</ProblemText> : null}
        <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
          {value.map((s) => (
            <View key={s} style={styles.item}>
              <Ionicons name="checkmark-circle" size={18} color={colors.success} />
              <Text style={styles.serial}>{s}</Text>
              <Pressable onPress={() => onChange(value.filter((v) => v !== s))} accessibilityRole="button" accessibilityLabel={`Remove ${s}`} style={styles.remove}>
                <Ionicons name="close-circle-outline" size={20} color={colors.danger} />
              </Pressable>
            </View>
          ))}
          {mode === 'out' ? (
            stock.isLoading ? (
              <Muted>Loading the serials in stock…</Muted>
            ) : stock.isError ? (
              <ProblemText>Could not load the serials in stock.</ProblemText>
            ) : choices.length ? (
              <>
                <Muted>In stock here</Muted>
                {choices.map((s) => (
                  <Pressable key={s} style={styles.item} onPress={() => add(s)} accessibilityRole="button" accessibilityLabel={`Add ${s}`}>
                    <Ionicons name="ellipse-outline" size={18} color={colors.muted} />
                    <Text style={styles.serial}>{s}</Text>
                  </Pressable>
                ))}
              </>
            ) : (stock.data ?? []).length === 0 ? (
              <Muted>No serials of this product are in stock here.</Muted>
            ) : null
          ) : null}
        </ScrollView>
        <Button label="Done" onPress={onClose} />
      </View>
      <BarcodeScanner
        visible={scanning}
        onClose={() => setScanning(false)}
        continuous
        title={`Scan serials · ${label}`}
        onScanned={(code) => {
          add(code);
        }}
      />
    </AppModal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay },
  sheet: { maxHeight: '85%', backgroundColor: colors.card, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.base, gap: spacing.sm },
  title: { fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text },
  row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  grow: { flex: 1 },
  list: { maxHeight: 320 },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, borderBottomWidth: 1, borderBottomColor: colors.borderLight },
  serial: { flex: 1, fontSize: typography.size.base, color: colors.text, fontFamily: 'monospace' },
  remove: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
