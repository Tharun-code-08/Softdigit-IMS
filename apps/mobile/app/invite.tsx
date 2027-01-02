import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Button, Input, Muted, Screen, Title, colors, KeyboardAvoider } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { GoogleButton } from '@/components/GoogleButton';
import { acceptInvite, getInvitePreview, joinInvite, type InvitePreview } from '@/lib/session';
import { requestSignOut } from '@/components/SignOutSheet';
import { getApiErrorMessage } from '@/lib/api-error';
import { describeError, NotSentError } from '@/lib/errors';
import { clearPendingInvite, savePendingInvite } from '@/lib/auth/pending-invite';
import { inviteView, newPasswordProblem, PASSWORD_HELP, validInviteToken } from '@/lib/auth/invite-rules';
import { roleLabel } from '@/lib/auth/workspace-rules';
import { useWorkspaceChoice } from '@/lib/auth/workspace-choice';
import { useAuthStore } from '@/store/authStore';
import { spacing, typography } from '@/theme';

/**
 * An invitation opened in the phone app (mobile roadmap P8), from retailims://invite?token=… (the
 * website's "Open in the app" button) or kept from before a sign-in. A new person joins with
 * Google or a password; an existing account signs in first; signed in as the invited email: join.
 */
export default function InviteScreen() {
  const params = useLocalSearchParams<{ token?: string }>();
  const token = validInviteToken(params.token);
  const signedInEmail = useAuthStore((s) => (s.accessToken ? s.user?.email : null));
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setProblem('This invitation link is not complete. Open it again from the email.');
      return;
    }
    let active = true;
    getInvitePreview(token)
      .catch((err) => {
        // The sign-in of this phone has ended while it waited. An invitation is read without one too.
        if (err instanceof NotSentError) return getInvitePreview(token);
        throw err;
      })
      .then((p) => {
        if (!active) return;
        setPreview(p);
        setName((current) => current || p.name || '');
      })
      .catch((err) => {
        if (!active) return;
        // Only a refusal of the invitation says that it is over. After no answer, too many tries (429) or in a version that is too old (426) it is
        // there when the app is opened again.
        const { status } = describeError(err);
        if (status !== undefined && status < 500 && status !== 426 && status !== 429) void clearPendingInvite();
        setProblem(getApiErrorMessage(err, 'This invitation has expired or was already used. Ask for a new one.'));
      });
    return () => {
      active = false;
    };
  }, [token]);

  const leave = async () => {
    await clearPendingInvite();
    if (router.canGoBack()) router.back();
    else router.replace('/' as Href);
  };

  const opened = async () => {
    await clearPendingInvite();
    // The invitation decided the workspace: no "Which workspace?" after it.
    useWorkspaceChoice.getState().setPending(false);
    router.replace('/' as Href);
  };

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(getApiErrorMessage(err, 'That did not work. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  const where = preview?.companyName ?? 'the workspace';
  const view = preview ? inviteView(preview.email, preview.accountExists, signedInEmail) : null;

  return (
    <Screen isBare>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <View style={styles.brand}>
            <AppLogo height={48} />
          </View>
          {problem ? (
            <>
              <Title style={styles.title}>Invitation not available</Title>
              <Muted style={styles.gap}>{problem}</Muted>
              <Button label="Back" variant="secondary" size="lg" onPress={() => void leave()} />
            </>
          ) : !preview || !view || !token ? (
            <View style={styles.loading}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            <>
              <Title style={styles.title}>{`Join ${where}`}</Title>
              <Muted style={styles.gap}>
                {`${preview.inviterName ? `${preview.inviterName} invited` : 'You are invited:'} ${preview.email} as ${roleLabel(preview.roleName)}${preview.shopName ? ` at ${preview.shopName}` : ''}.`}
              </Muted>

              {view === 'join' ? (
                <Button label={`Join ${where}`} size="lg" loading={busy} onPress={() => void run(async () => { await joinInvite(token); await opened(); })} />
              ) : null}

              {view === 'other-account' ? (
                <>
                  <Muted style={styles.gap}>{`You are signed in as ${signedInEmail}. Sign out, then open the invitation again to join with ${preview.email}.`}</Muted>
                  <Button label="Sign out" variant="secondary" size="lg" loading={busy} onPress={() => void requestSignOut({ before: () => savePendingInvite(token) })} />
                </>
              ) : null}

              {view === 'sign-in' ? (
                <>
                  <Muted style={styles.gap}>{`${preview.email} already has an account. Sign in to join; your other workspaces stay as they are.`}</Muted>
                  <Button
                    label="Sign in to join"
                    size="lg"
                    onPress={() => void run(async () => { await savePendingInvite(token); router.replace('/(auth)/sign-in' as Href); })}
                  />
                </>
              ) : null}

              {view === 'create' ? (
                <>
                  <GoogleButton purpose="invite" inviteToken={token} onError={setError} />
                  <Muted style={styles.or}>{`Use the Google account for ${preview.email}, or set a password:`}</Muted>
                  <Input testID="invite-name" label="Your name" placeholder="Asha Rao" autoComplete="name" textContentType="name" value={name} onChangeText={setName} maxLength={100} />
                  <Input testID="invite-password" label="Password" placeholder="Password" secureToggle autoComplete="new-password" textContentType="newPassword" value={password} onChangeText={setPassword} />
                  <Input testID="invite-confirm" label="Password again" placeholder="Password again" secureToggle autoComplete="new-password" textContentType="newPassword" value={confirm} onChangeText={setConfirm} />
                  <Muted style={styles.help}>{PASSWORD_HELP}</Muted>
                  <Button
                    label={`Join ${where}`}
                    size="lg"
                    loading={busy}
                    onPress={() => {
                      const bad = name.trim() ? newPasswordProblem(password, confirm) : 'Enter your name.';
                      if (bad) {
                        setError(bad);
                        return;
                      }
                      void run(async () => { await acceptInvite(token, name.trim(), password); setPassword(''); setConfirm(''); await opened(); });
                    }}
                  />
                </>
              ) : null}

              {error ? (
                <Text style={styles.error} accessibilityRole="alert">
                  {error}
                </Text>
              ) : null}
              <Pressable onPress={() => void leave()} hitSlop={8} accessibilityRole="link" style={styles.link}>
                <Text style={styles.linkText}>Not now</Text>
              </Pressable>
            </>
          )}
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { paddingVertical: spacing.xl },
  brand: { alignItems: 'center' },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  title: { textAlign: 'center', marginTop: spacing.lg },
  gap: { textAlign: 'center', marginTop: spacing.sm, marginBottom: spacing.lg },
  or: { textAlign: 'center', marginVertical: spacing.md },
  help: { fontSize: typography.size.sm, marginBottom: spacing.md },
  error: { color: colors.danger, fontSize: typography.size.base, marginTop: spacing.sm, textAlign: 'center' },
  link: { alignSelf: 'center', marginTop: spacing.md, minHeight: 48, justifyContent: 'center' },
  linkText: { color: colors.primaryText, fontSize: typography.size.base, fontWeight: '600' },
});
