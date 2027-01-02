import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Vibration,
  View,
  type TextInputInstance,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { Button } from '@/components/ui';
import { isLocked } from '@/store/lockStore';
import { colors, spacing, typography } from '@/theme';

/** Same code scanned again within this window is ignored (camera re-fires + accidental re-aim). */
const PER_CODE_COOLDOWN_MS = 2500;
/** Minimum gap between any two accepted scans, after processing finishes. */
const SCAN_LOCK_TAIL_MS = 600;
/** Short buzz so the operator knows a scan registered without looking at the screen. */
const SCAN_VIBRATION_MS = 40;

type Props = {
  visible: boolean;
  onClose: () => void;
  /**
   * Called once per accepted scan. May be async — the scanner stays locked
   * (with a "Processing…" indicator) until it settles. Return false to keep
   * scanning (e.g. code not found), anything else closes unless `continuous`.
   */
  onScanned: (code: string) => void | boolean | Promise<void | boolean>;
  title?: string;
  /** Keep the scanner open after a successful scan (for scanning many items in a row). */
  continuous?: boolean;
  /** Inline status message shown inside the scanner overlay after a scan. */
  statusMessage?: string | null;
  /** Tone for the status message. */
  statusTone?: 'success' | 'error' | 'info';
  /** Over the box for typing a code, such as the line that was scanned last with its number. */
  panel?: ReactNode;
  /** The camera reads nothing, such as while a number in the panel has the keyboard. */
  isPaused?: boolean;
};

export function BarcodeScanner({
  visible,
  onClose,
  onScanned,
  title = 'Scan barcode',
  continuous = false,
  statusMessage,
  statusTone = 'info',
  panel,
  isPaused = false,
}: Props) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [processing, setProcessing] = useState(false);
  const [lastCode, setLastCode] = useState<string | null>(null);
  const [torch, setTorch] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [scanCount, setScanCount] = useState(0);
  const manualInputRef = useRef<TextInputInstance>(null);
  const lockedRef = useRef(false);
  const recentScans = useRef(new Map<string, number>());
  // Another page can come over this one while the camera is open, such as by a shortcut of the app's icon. The camera would lie over that page, and what is scanned for it would land here.
  const latest = useRef({ visible, onClose });
  latest.current = { visible, onClose };
  useFocusEffect(useCallback(() => () => {
    if (latest.current.visible) latest.current.onClose();
  }, []));

  useEffect(() => {
    if (visible && permission && !permission.granted && permission.canAskAgain) {
      requestPermission();
    }
  }, [visible, permission, requestPermission]);

  useEffect(() => {
    if (!visible) {
      setLastCode(null);
      setProcessing(false);
      setTorch(false);
      setManualCode('');
      setScanCount(0);
      lockedRef.current = false;
      recentScans.current.clear();
    }
  }, [visible]);

  /**
   * Closing this modal while its keyboard is up destroys the window before
   * Android reports the keyboard as hidden, which leaves the form underneath
   * padded as if the keyboard were still open. Hide it first, then close.
   */
  const close = () => {
    if (!Keyboard.isVisible()) {
      onClose();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      subscription.remove();
      onClose();
    };
    const subscription = Keyboard.addListener('keyboardDidHide', finish);
    manualInputRef.current?.blur();
    Keyboard.dismiss();
    // Never leave the scanner stuck open if the hide event does not arrive.
    setTimeout(finish, 600);
  };

  /** `manual` entries skip the per-code cooldown: typing the same code twice is deliberate. */
  const handleScan = async ({ data }: { data: string }, manual = false) => {
    const code = data?.trim();
    // Behind the app lock nothing is read: a scan adds to a document or saves a count.
    if (!code || lockedRef.current || isLocked() || (isPaused && !manual)) return;

    const now = Date.now();
    if (!manual) {
      const lastSeen = recentScans.current.get(code);
      if (lastSeen !== undefined && now - lastSeen < PER_CODE_COOLDOWN_MS) return;
    }
    recentScans.current.set(code, now);

    lockedRef.current = true;
    setProcessing(true);
    setLastCode(code);
    Vibration.vibrate(SCAN_VIBRATION_MS);
    try {
      const keepOpen = await onScanned(code);
      setScanCount((count) => count + 1);
      if (!continuous && keepOpen !== false) {
        close();
        return;
      }
    } finally {
      setProcessing(false);
      setTimeout(() => {
        lockedRef.current = false;
      }, SCAN_LOCK_TAIL_MS);
    }
  };

  const submitManual = () => {
    const code = manualCode.trim();
    if (!code) return;
    setManualCode('');
    void handleScan({ data: code }, true);
  };

  const statusBg =
    statusTone === 'success'
      ? 'rgba(22,163,74,0.85)'
      : statusTone === 'error'
        ? 'rgba(220,38,38,0.85)'
        : 'rgba(0,0,0,0.65)';

  return (
    <AppModal visible={visible} animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView style={styles.container} behavior="padding">
        <View style={[styles.header, { paddingTop: insets.top + spacing.md }]}>
          <View style={styles.headerText}>
            <Text style={styles.title}>{title}</Text>
            {continuous ? (
              <Text style={styles.count} accessibilityLiveRegion="polite">
                {scanCount === 1 ? '1 scan' : `${scanCount} scans`}
              </Text>
            ) : null}
          </View>
          {permission?.granted ? (
            <Pressable
              onPress={() => setTorch((on) => !on)}
              hitSlop={12}
              style={styles.headerButton}
              accessibilityRole="button"
              accessibilityLabel={torch ? 'Turn torch off' : 'Turn torch on'}
              accessibilityState={{ selected: torch }}
            >
              <Ionicons name={torch ? 'flashlight' : 'flashlight-outline'} size={26} color={torch ? '#facc15' : '#fff'} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={close}
            hitSlop={12}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Close scanner"
          >
            <Ionicons name="close" size={28} color="#fff" />
          </Pressable>
        </View>

        {permission?.granted ? (
          <CameraView
            style={[styles.camera, panel ? styles.cameraLow : null]}
            facing="back"
            active={visible}
            enableTorch={torch}
            barcodeScannerSettings={{
              barcodeTypes: ['code128', 'code39', 'ean13', 'ean8', 'upc_a', 'upc_e', 'qr', 'itf14', 'pdf417', 'datamatrix', 'aztec'],
            }}
            onBarcodeScanned={handleScan}
          >
            <View style={styles.overlay}>
              <View style={[styles.frame, panel ? styles.frameLow : null, processing && styles.frameBusy]} />

              {processing ? (
                <View style={styles.statusRow}>
                  <ActivityIndicator color="#fff" size="small" />
                  <Text style={styles.hint}>Processing…</Text>
                </View>
              ) : statusMessage ? (
                <View style={[styles.inlineStatus, { backgroundColor: statusBg }]} accessibilityLiveRegion="assertive">
                  <Ionicons
                    name={statusTone === 'success' ? 'checkmark-circle' : statusTone === 'error' ? 'alert-circle' : 'information-circle'}
                    size={18}
                    color="#fff"
                  />
                  <Text style={styles.inlineStatusText}>{statusMessage}</Text>
                </View>
              ) : (
                <Text style={styles.hint}>{isPaused ? 'Nothing is scanned while you type a number' : 'Point the camera at a barcode or QR code'}</Text>
              )}

              {continuous && lastCode && !processing && !statusMessage ? (
                <View style={styles.lastScan}>
                  <Ionicons name="checkmark-circle" size={18} color={colors.success} />
                  <Text style={styles.lastScanText} numberOfLines={1}>{lastCode}</Text>
                </View>
              ) : null}
            </View>
          </CameraView>
        ) : (
          <View style={styles.permission}>
            <Ionicons name="camera-outline" size={48} color="#fff" />
            <Text style={styles.permissionText}>
              {permission?.canAskAgain === false
                ? 'Camera access is turned off for this app. Turn it on in settings, or type the code below.'
                : 'Camera permission is required to scan. You can also type the code below.'}
            </Text>
            {permission?.canAskAgain !== false ? (
              <Button label="Grant camera access" onPress={() => requestPermission()} />
            ) : (
              <Button label="Open settings" onPress={() => void Linking.openSettings()} />
            )}
            {statusMessage ? (
              <View style={[styles.inlineStatus, { backgroundColor: statusBg }]} accessibilityLiveRegion="assertive">
                <Text style={styles.inlineStatusText}>{statusMessage}</Text>
              </View>
            ) : null}
          </View>
        )}

        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.base }]}>
          {panel ? <ScrollView style={styles.panel} keyboardShouldPersistTaps="handled">{panel}</ScrollView> : null}
          {/* Damaged labels and denied camera access both need a way in without the camera. It makes room while a number of the panel has the keyboard. */}
          {isPaused ? null : (
            <View style={styles.manualRow}>
              <TextInput
                ref={manualInputRef}
                style={styles.manualInput}
                placeholder="Type a barcode or product code"
                placeholderTextColor="#9ca3af"
                autoCapitalize="characters"
                autoCorrect={false}
                returnKeyType="done"
                value={manualCode}
                onChangeText={setManualCode}
                onSubmitEditing={submitManual}
                accessibilityLabel="Type a barcode or product code"
              />
              <Pressable
                onPress={submitManual}
                disabled={!manualCode.trim() || processing}
                style={[styles.manualButton, (!manualCode.trim() || processing) && styles.manualButtonDisabled]}
                accessibilityRole="button"
                accessibilityLabel="Add typed code"
              >
                <Text style={styles.manualButtonText}>Add</Text>
              </Pressable>
            </View>
          )}
          {continuous && !isPaused ? <Button label="Done scanning" onPress={close} /> : null}
        </View>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.base,
    paddingBottom: spacing.md,
  },
  headerText: { flex: 1 },
  headerButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  title: {
    color: '#fff',
    fontSize: typography.size.lg,
    fontWeight: typography.weight.semibold as '600',
  },
  count: { color: '#d1d5db', fontSize: typography.size.sm, marginTop: 2 },
  camera: { flex: 1 },
  // The panel leaves it less room, and the frame would stand over what is beside it.
  cameraLow: { overflow: 'hidden' },
  frameLow: { height: 130 },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  frame: {
    width: 260,
    height: 260,
    borderWidth: 2,
    borderColor: '#fff',
    borderRadius: 12,
    backgroundColor: 'transparent',
  },
  frameBusy: { borderColor: colors.success },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  hint: { color: '#fff', marginTop: spacing.md, fontSize: typography.size.md, textAlign: 'center', paddingHorizontal: spacing.xl },
  inlineStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderRadius: 10,
    maxWidth: 300,
  },
  inlineStatusText: { color: '#fff', fontSize: typography.size.md, flex: 1, flexWrap: 'wrap' },
  lastScan: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.md,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 8,
    maxWidth: 280,
  },
  lastScanText: { color: '#fff', fontSize: typography.size.sm, flex: 1 },
  permission: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.md,
  },
  permissionText: { color: '#fff', textAlign: 'center', fontSize: typography.size.md },
  // With large text the panel gives way, and scrolls: the box for typing and the button stay.
  footer: { flexShrink: 1, paddingHorizontal: spacing.base, paddingTop: spacing.md, gap: spacing.md },
  panel: { flexGrow: 0, flexShrink: 1 },
  manualRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  manualInput: {
    flex: 1,
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#4b5563',
    backgroundColor: '#111827',
    color: '#fff',
    paddingHorizontal: spacing.md,
    fontSize: typography.size.md,
  },
  manualButton: {
    minHeight: 48,
    minWidth: 64,
    paddingHorizontal: spacing.base,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manualButtonDisabled: { opacity: 0.4 },
  manualButtonText: { color: '#fff', fontWeight: typography.weight.semibold as '600', fontSize: typography.size.md },
});
