import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/ui';
import { getApiErrorMessage } from '@/lib/api-error';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { readHeldWork } from '@/lib/auth/sign-out-data';
import { heldWords, lookFirstWords, unsentNoun, type HeldWork, type UnsentChoice } from '@/lib/auth/sign-out-rules';
import { useIsOnline } from '@/lib/network';
import { sendAllThatWaits } from '@/lib/send-waiting';
import { logoutSession } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';
import { isLocked, useLockStore } from '@/store/lockStore';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * Signing out from inside the app:
 *
 *   if (await requestSignOut()) router.replace('/(auth)/sign-in');
 *
 * When the phone still holds work the server has not answered for, the person says what happens to
 * it first: send now, keep it for their next sign-in, or delete it.
 */
type Request = { id: number; userId: string; before?: () => Promise<void>; resolve: (signedOut: boolean) => void };

let pending: Request | null = null;
let signingOut = false;
let count = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** `before` runs once the person has decided to go, just before the sign-out. */
export function requestSignOut(options: { before?: () => Promise<void> } = {}): Promise<boolean> {
  const userId = useAuthStore.getState().user?.id;
  if (!userId || pending || isLocked()) return Promise.resolve(false);
  return new Promise((resolve) => {
    pending = { id: ++count, userId, before: options.before, resolve };
    emit();
  });
}

function close(signedOut: boolean): void {
  const current = pending;
  pending = null;
  emit();
  current?.resolve(signedOut);
}

// The question goes away when the app locks; a sign-out already running finishes.
useLockStore.subscribe((state) => {
  if (pending && !signingOut && lockShowing(state)) close(false);
});

export function SignOutHost() {
  const request = useSyncExternalStore(subscribe, () => pending);
  return request ? <SignOutSheet key={request.id} request={request} /> : null;
}

function SignOutSheet({ request }: { request: Request }) {
  const insets = useSafeAreaInsets();
  const online = useIsOnline();
  const [work, setWork] = useState<HeldWork | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState<'send' | 'sign-out' | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void readHeldWork(request.userId, useAuthStore.getState().user?.companyId)
      .catch(() => ({ unsent: 0, unconfirmed: 0 }))
      .then((held) => {
        if (live) setWork(held);
      });
    return () => {
      live = false;
    };
  }, [request]);

  async function signOut(choice: UnsentChoice) {
    signingOut = true;
    setBusy('sign-out');
    try {
      await request.before?.();
      await logoutSession({ unsent: choice });
      close(true);
    } catch (error) {
      setNote(getApiErrorMessage(error, 'Could not sign out. Try again.'));
      setBusy(null);
    } finally {
      signingOut = false;
    }
  }

  async function sendNow() {
    setBusy('send');
    setNote(null);
    let failed: string | null = null;
    try {
      await sendAllThatWaits();
    } catch (error) {
      failed = getApiErrorMessage(error, 'Could not send.');
    }
    const held = await readHeldWork(request.userId, useAuthStore.getState().user?.companyId).catch(() => null);
    // Closed while sending (the app locked): nothing more happens.
    if (pending !== request) return;
    setBusy(null);
    if (!held) return setNote(failed);
    setWork(held);
    if (held.unsent === 0 && held.unconfirmed === 0) return void signOut('keep');
    const stillHere = held.unsent - (held.elsewhere ?? 0);
    setNote(stillHere === 0 ? 'What waited in this workspace has been sent.' : (failed ?? 'Some could not be sent. Sync status says why.'));
  }

  const held = work ? work.unsent + work.unconfirmed > 0 : false;
  // Only what was made in the open company can be sent now.
  const elsewhere = work?.elsewhere ?? 0;
  const sendable = work ? work.unsent - elsewhere : 0;

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => (busy ? undefined : close(false))}>
      <Pressable style={styles.backdrop} onPress={() => (busy ? undefined : close(false))} accessibilityLabel="Cancel" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]} accessibilityViewIsModal testID="sign-out-sheet">
        {!work ? (
          <>
            <Text style={styles.title}>Sign out?</Text>
            <ActivityIndicator color={colors.primary} />
          </>
        ) : deleting ? (
          <>
            <Text style={styles.title} accessibilityRole="header">
              Delete them?
            </Text>
            <Text style={styles.message}>
              {`This phone deletes ${heldWords(work)}. This cannot be undone. Anything the server already has stays there. ${lookFirstWords(work)}`}
            </Text>
            <Button label="Delete and sign out" variant="danger" loading={busy === 'sign-out'} onPress={() => void signOut('delete')} />
            <Button label="Back" variant="ghost" disabled={busy !== null} onPress={() => setDeleting(false)} />
          </>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header">
              Sign out?
            </Text>
            <Text style={styles.message}>
              {held
                ? `This phone has ${heldWords(work)}. What you keep waits here until you sign in again. Other drafts and downloaded files are removed.${sendable > 0 && !online ? ' You’re offline, so nothing can be sent now.' : ''}${elsewhere > 0 ? ` ${elsewhere} of the ${unsentNoun(work)}s wait${elsewhere === 1 ? 's' : ''} in another workspace and ${elsewhere === 1 ? 'is' : 'are'} sent after switching there.` : ''}`
                : 'Your drafts and downloaded files are removed from this phone.'}
            </Text>
            {note ? (
              <Text style={styles.note} accessibilityRole="alert">
                {note}
              </Text>
            ) : null}
            {sendable > 0 && online ? <Button label="Send now" loading={busy === 'send'} disabled={busy !== null} onPress={() => void sendNow()} /> : null}
            <Button
              label={held ? 'Keep them for me and sign out' : 'Sign out'}
              variant={held ? 'secondary' : 'danger'}
              loading={busy === 'sign-out'}
              disabled={busy !== null}
              onPress={() => void signOut('keep')}
            />
            {held ? <Button label="Delete them" variant="ghost" disabled={busy !== null} onPress={() => setDeleting(true)} /> : null}
            <Button label="Cancel" variant="ghost" disabled={busy !== null} onPress={() => close(false)} />
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    gap: spacing.sm,
  },
  title: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text, textAlign: 'center' },
  message: { fontSize: typography.size.base, lineHeight: 22, color: colors.muted, textAlign: 'center', marginBottom: spacing.sm },
  note: { fontSize: typography.size.sm, color: colors.dangerSolid, textAlign: 'center' },
});
