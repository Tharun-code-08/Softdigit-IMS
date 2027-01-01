import { applyAccessToken, extractMobileAuthPayload, api, refreshSessionOnce } from '@/api/client';
import { clearSession, loadSession, saveSession } from '@/lib/secure-storage';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { clearLocalSession, clearWorkspaceChat } from '@/lib/session-cleanup';
import { useAccessStore } from '@/store/accessStore';
import { clearEmailHint, cleanUpLegacySignIn } from '@/lib/auth/legacy-cleanup';
import { initAppLock } from '@/lib/auth/app-lock';
import { useLockStore } from '@/store/lockStore';
import { clearQueryCache } from '@/lib/query-client';
import { unregisterCurrentDevice } from '@/lib/device-info';
import { extractMfaChallenge, type MfaChallenge, type MfaFactor } from '@/lib/mfa';
import { deviceTokenHeaders, setDeviceToken } from '@/lib/auth/device-token';
import { extractCodeSent, extractDeviceToken, extractEmailStep, type CodeSent, type EmailStep } from '@/lib/auth/phone-sign-in-rules';
import { unwrapData } from '@/lib/envelope';
import { extractGoogleStep, type GoogleStep } from '@/lib/auth/google-rules';
import { setPhoneWorkspace, useWorkspaceChoice } from '@/lib/auth/workspace-choice';
import { clearStepUp, registerStepUpKey } from '@/lib/auth/step-up';
import { needsSetup } from '@/lib/auth/start-route';
import { whenUnlocked } from '@/lib/auth/lock-wait';
import { removePersonalData } from '@/lib/auth/sign-out-data';
import type { UnsentChoice } from '@/lib/auth/sign-out-rules';
import { useSignInStore } from '@/store/signInStore';

export type { MfaChallenge } from '@/lib/mfa';

let bootstrapPromise: Promise<void> | null = null;

/**
 * Restores the stored session at app start. Safe to call more than once: a
 * remount of the root layout joins the run already in progress instead of
 * starting a second refresh with the same (single-use) refresh token.
 */
export function bootstrapSession(): Promise<void> {
  if (!bootstrapPromise) {
    bootstrapPromise = runBootstrap().finally(() => {
      bootstrapPromise = null;
    });
  }
  return bootstrapPromise;
}

async function runBootstrap(): Promise<void> {
  // Once per install: the saved password of the old biometric sign-in and "remember me".
  await cleanUpLegacySignIn();
  // Before the first refresh: it tells the server whether this phone can lock (X-App-Lock).
  await initAppLock();
  const { accessToken, refreshToken, userJson } = await loadSession();
  if (!accessToken || !refreshToken || !userJson) {
    // Nobody signed in: nothing to lock.
    useLockStore.getState().unlock();
    useAuthStore.getState().setInitialized(true);
    return;
  }
  let user: AuthUser;
  try {
    user = JSON.parse(userJson) as AuthUser;
  } catch {
    await clearSession();
    useAuthStore.getState().setInitialized(true);
    return;
  }
  useAuthStore.getState().setSession(accessToken, refreshToken, user);
  applyAccessToken(accessToken);
  try {
    // Stores and persists the rotated tokens itself.
    await refreshSessionOnce();
  } catch (err) {
    // Offline or a server error keeps the stored session; only a rejected
    // refresh token signs the user out.
    const status = (err as { response?: { status?: number } }).response?.status;
    if (status === 401 || status === 403) {
      applyAccessToken(null);
      await clearLocalSession();
      // Nobody is signed in any more: nothing to lock (the sign-in screen opens unlocked).
      useLockStore.getState().unlock();
    }
  }
  useAuthStore.getState().setInitialized(true);
}

export type LoginResult = { status: 'signed-in' } | { status: 'mfa-required'; challenge: MfaChallenge };
export type PhoneSignInResult = LoginResult | { status: 'email-code'; step: EmailStep };

/**
 * `fresh`: a new sign-in (the phone then settles which workspace to open, P7); false when the
 * session only moved to another workspace (switching, joining by invitation).
 */
async function storeSignedInSession(payload: unknown, options: { fresh?: boolean } = {}): Promise<void> {
  const auth = extractMobileAuthPayload(payload);
  if (!auth) throw new Error('Unexpected login response');
  useWorkspaceChoice.getState().setPending(options.fresh !== false);
  // A new sign-in opens behind the phone's own unlock (where the app lock is on), set before the
  // session appears so that nothing shows first. Moving workspace leaves the lock as it is.
  if (options.fresh !== false) useLockStore.getState().signedIn();
  useAuthStore.getState().setSession(auth.accessToken, auth.refreshToken, auth.user);
  useAccessStore.getState().setSignedOutReason(null);
  // The server remembers this phone after a full sign-in (number sign-ins skip the email code).
  const deviceToken = extractDeviceToken(payload);
  if (deviceToken) await setDeviceToken(deviceToken);
  applyAccessToken(auth.accessToken);
  await saveSession(auth.accessToken, auth.refreshToken, JSON.stringify(auth.user));
  // Right after a full sign-in this phone may register its step-up key without a code (P10). Not
  // while a set-up step is pending: the server only allows set-up then; the two-step set-up
  // screen registers it once that is done (P12).
  // The key may ask for a fingerprint of its own, so it waits for the unlock to be done with.
  if (options.fresh !== false && !needsSetup(auth.user)) {
    void whenUnlocked().then((open) => (open ? registerStepUpKey(auth.user.id) : undefined));
  }
  // Device + push registration runs from useNotificationSetup once the
  // authenticated app shell mounts (it needs a push token).
}

/** Email + password sign-in. The server opens the workspace used last (switch in Settings). */
export async function loginWithCredentials(email: string, password: string): Promise<LoginResult> {
  const res = await api.post('/auth/mobile/login', { email, password }, { headers: await deviceTokenHeaders() });
  const challenge = extractMfaChallenge(res.data);
  if (challenge) return { status: 'mfa-required', challenge };
  await storeSignedInSession(res.data);
  return { status: 'signed-in' };
}

/**
 * Finish a two-step sign-in with a 6-digit authenticator code or a backup code.
 * The native route returns the refresh token in the body (no cookies).
 */
export async function completeMfaLogin(
  challengeToken: string,
  factor: MfaFactor,
): Promise<void> {
  const res = await api.post('/auth/mobile/mfa/login/verify', { challengeToken, ...factor }, { headers: await deviceTokenHeaders() });
  await storeSignedInSession(res.data);
}

/** Which ways to sign in this server offers: number (while text messages are on) and Google (when set up). */
export async function getSignInOptions(): Promise<{ phone: boolean; google: boolean; testMode: boolean }> {
  const res = await api.get('/auth/mobile/sign-in-options');
  const data = unwrapData<{ phone?: boolean; google?: boolean; testMode?: boolean }>(res.data);
  return { phone: data?.phone === true, google: data?.google === true, testMode: data?.testMode === true };
}

/**
 * Continue with Google (mobile roadmap A8/P5). The browser tab part is in lib/auth/google-sign-in;
 * these are the server calls. The final answer is a session, the two-step step, or a next step
 * (connect with the password / create an account) carrying a ticket.
 */
export type GoogleResult = LoginResult | { status: 'step'; step: GoogleStep };

export async function googleStart(purpose: 'login' | 'signup' | 'invite', codeChallenge: string, returnUrl: string, inviteToken?: string): Promise<{ beginUrl: string }> {
  const res = await api.post('/auth/mobile/google/start', { purpose, codeChallenge, returnUrl, ...(inviteToken ? { inviteToken } : {}) });
  const data = unwrapData<{ beginUrl?: string }>(res.data);
  if (!data?.beginUrl) throw new Error('Unexpected response');
  return { beginUrl: data.beginUrl };
}

async function googleSignedIn(payload: unknown): Promise<GoogleResult> {
  const challenge = extractMfaChallenge(payload);
  if (challenge) return { status: 'mfa-required', challenge };
  const step = extractGoogleStep(payload);
  if (step) return { status: 'step', step };
  await storeSignedInSession(payload);
  return { status: 'signed-in' };
}

export async function googleExchange(code: string, verifier: string): Promise<GoogleResult> {
  const res = await api.post('/auth/mobile/google/exchange', { code, verifier }, { headers: await deviceTokenHeaders() });
  return googleSignedIn(res.data);
}

/** An account already uses this email: its password connects Google once and signs in. */
export async function googleLink(ticket: string, password: string): Promise<GoogleResult> {
  const res = await api.post('/auth/mobile/google/link', { ticket, password }, { headers: await deviceTokenHeaders() });
  return googleSignedIn(res.data);
}

/** No account uses this Google account: create one (signed in at the survey step). */
export async function googleConfirmSignup(ticket: string): Promise<GoogleResult> {
  const res = await api.post('/auth/mobile/google/confirm-signup', { ticket }, { headers: await deviceTokenHeaders() });
  return googleSignedIn(res.data);
}

/** Sends a sign-in code to the number (the server answers the same for every number). */
export async function startPhoneSignIn(phoneDigits: string): Promise<CodeSent> {
  const res = await api.post('/auth/mobile/phone/start', { phone: phoneDigits }, { headers: await deviceTokenHeaders() });
  const sent = extractCodeSent(res.data);
  if (!sent) throw new Error('Unexpected response');
  return sent;
}

/** The SMS code: signed in, two-step needed, or (on a phone not remembered) the emailed code. */
export async function verifyPhoneSignIn(ticket: string, code: string): Promise<PhoneSignInResult> {
  const res = await api.post('/auth/mobile/phone/verify', { ticket, code }, { headers: await deviceTokenHeaders() });
  const challenge = extractMfaChallenge(res.data);
  if (challenge) return { status: 'mfa-required', challenge };
  const step = extractEmailStep(res.data);
  if (step) return { status: 'email-code', step };
  await storeSignedInSession(res.data);
  return { status: 'signed-in' };
}

/** The code sent to the account's email for a new phone. */
export async function verifyPhoneEmailCode(ticket: string, code: string): Promise<void> {
  const res = await api.post('/auth/mobile/phone/email/verify', { ticket, code });
  await storeSignedInSession(res.data);
}

/**
 * Creating an account in the phone app (mobile roadmap A6/P4): email first, then the number.
 * The account exists only after both codes; the last step signs in (at the survey step).
 */
export type SignupStarted = { ticket: string; emailMasked: string; expiresAt: string; testMode: boolean };
export async function signupStart(input: { name: string; email: string; marketingOptIn: boolean }): Promise<SignupStarted> {
  const res = await api.post('/auth/mobile/signup/start', { ...input, agreedToTerms: true });
  const data = unwrapData<Partial<SignupStarted>>(res.data);
  if (!data?.ticket) throw new Error('Unexpected response');
  return { ticket: data.ticket, emailMasked: String(data.emailMasked ?? ''), expiresAt: String(data.expiresAt ?? ''), testMode: data.testMode === true };
}

export async function signupVerifyEmail(ticket: string, code: string): Promise<void> {
  await api.post('/auth/mobile/signup/email/verify', { ticket, code });
}

export type SignupPhoneSent = { phoneTicket: string; phoneMasked: string; expiresAt: string; testMode: boolean };
export async function signupStartPhone(ticket: string, phoneDigits: string): Promise<SignupPhoneSent> {
  const res = await api.post('/auth/mobile/signup/phone/start', { ticket, phone: phoneDigits });
  const data = unwrapData<Partial<SignupPhoneSent>>(res.data);
  if (!data?.phoneTicket) throw new Error('Unexpected response');
  return { phoneTicket: data.phoneTicket, phoneMasked: String(data.phoneMasked ?? ''), expiresAt: String(data.expiresAt ?? ''), testMode: data.testMode === true };
}

export async function signupVerifyPhone(ticket: string, phoneTicket: string, code: string): Promise<void> {
  const res = await api.post('/auth/mobile/signup/phone/verify', { ticket, phoneTicket, code });
  await storeSignedInSession(res.data);
}

/** Settings › Mobile number: the account's number (masked) and whether one can be added. */
export type PhoneStatus = { phone: string | null; canAdd: boolean; testMode: boolean };
export async function getPhoneStatus(): Promise<PhoneStatus> {
  const res = await api.get('/me/phone');
  const data = unwrapData<Partial<PhoneStatus>>(res.data);
  return { phone: typeof data?.phone === 'string' ? data.phone : null, canAdd: data?.canAdd === true, testMode: data?.testMode === true };
}

export async function startAddPhone(phoneDigits: string): Promise<CodeSent> {
  const res = await api.post('/me/phone/start', { phone: phoneDigits });
  const sent = extractCodeSent(res.data);
  if (!sent) throw new Error('Unexpected response');
  return sent;
}

export async function verifyAddPhone(ticket: string, code: string): Promise<string> {
  const res = await api.post('/me/phone/verify', { ticket, code });
  return String(unwrapData<{ phone?: string }>(res.data)?.phone ?? '');
}

/**
 * Account security from the phone app (mobile roadmap A11/P11). The sensitive calls are confirmed
 * by the request client's step-up retry (P10): fingerprint / face / PIN, or a code.
 */
export async function startChangePhone(phoneDigits: string): Promise<CodeSent> {
  const res = await api.post('/me/phone/change/start', { phone: phoneDigits });
  const sent = extractCodeSent(res.data);
  if (!sent) throw new Error('Unexpected response');
  return sent;
}

export async function verifyChangePhone(ticket: string, code: string): Promise<string> {
  const res = await api.post('/me/phone/change/verify', { ticket, code });
  return String(unwrapData<{ phone?: string }>(res.data)?.phone ?? '');
}

export async function removePhone(): Promise<void> {
  await api.delete('/me/phone');
}

export type AccountSecurity = { mfaEnabled: boolean; mfaRecommended: boolean; mfaRequired: boolean; googleConnected: boolean; googleEmail: string | null; phone: string | null };
export async function getAccountSecurity(): Promise<AccountSecurity> {
  const res = await api.get('/auth/account-security');
  const d = unwrapData<Partial<AccountSecurity>>(res.data);
  return { mfaEnabled: d?.mfaEnabled === true, mfaRecommended: d?.mfaRecommended === true, mfaRequired: d?.mfaRequired === true, googleConnected: d?.googleConnected === true, googleEmail: d?.googleEmail ?? null, phone: d?.phone ?? null };
}

export type SignInSession = { id: string; deviceName: string | null; client: string | null; userAgent: string | null; ip: string | null; createdAt: string; lastSeenAt: string };
export async function listSignInSessions(): Promise<SignInSession[]> {
  const res = await api.get('/auth/sessions');
  const d = unwrapData<{ sessions?: SignInSession[] }>(res.data);
  return Array.isArray(d?.sessions) ? d.sessions : [];
}

export async function signOutSession(sessionId: string): Promise<void> {
  await api.delete(`/auth/sessions/${sessionId}`);
}

export async function signOutEverywhereElse(): Promise<number> {
  const { refreshToken } = useAuthStore.getState();
  if (!refreshToken) throw new Error('Sign in again on this phone, then try again.');
  const res = await api.post('/auth/mobile/sessions/sign-out-everywhere', { refreshToken });
  return Number(unwrapData<{ signedOut?: number }>(res.data)?.signedOut ?? 0);
}

/**
 * Change the password. The server then signs every device out, this phone too, so the person
 * signs in again with the new password.
 */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await api.patch('/auth/password', { currentPassword, newPassword });
  await clearStepUp(useAuthStore.getState().user?.id);
  useAccessStore.getState().setSignedOutReason('Your password was changed. Sign in with the new password.');
  applyAccessToken(null);
  await clearLocalSession();
}

/**
 * Two-step set-up in the phone app (mobile roadmap P12). The server makes the authenticator key
 * and checks the codes; "new backup codes" and "turn off" also need "Confirm it's you" (P10).
 */
export type TwoStepSetup = { challengeToken: string; otpAuthUrl: string; manualCode: string; qrCodeDataUrl: string | null };
export async function startTwoStepSetup(): Promise<TwoStepSetup> {
  const res = await api.post('/auth/mfa/settings/enroll/start');
  const d = unwrapData<Partial<TwoStepSetup>>(res.data);
  if (!d?.challengeToken || !d.manualCode || !d.otpAuthUrl) throw new Error('Unexpected response');
  return { challengeToken: d.challengeToken, otpAuthUrl: d.otpAuthUrl, manualCode: d.manualCode, qrCodeDataUrl: d.qrCodeDataUrl ?? null };
}

export async function confirmTwoStepSetup(challengeToken: string, code: string): Promise<string[]> {
  const res = await api.post('/auth/mfa/settings/enroll/verify', { token: challengeToken, code });
  return unwrapData<{ backupCodes?: string[] }>(res.data)?.backupCodes ?? [];
}

export async function newBackupCodes(code: string): Promise<string[]> {
  const res = await api.post('/auth/mfa/settings/backup-codes/regenerate', { code });
  return unwrapData<{ backupCodes?: string[] }>(res.data)?.backupCodes ?? [];
}

export async function turnOffTwoStep(code: string): Promise<void> {
  // The screen asks for the code of the app: without the word, the server reads it as the account's main way.
  await api.post('/auth/mfa/settings/disable', { code, method: 'totp' });
}

export async function googleLinkStart(returnUrl: string): Promise<{ beginUrl: string }> {
  const res = await api.post('/auth/mobile/google/link/start', { returnUrl });
  const data = unwrapData<{ beginUrl?: string }>(res.data);
  if (!data?.beginUrl) throw new Error('Unexpected response');
  return { beginUrl: data.beginUrl };
}

/**
 * Moves this session to another workspace the person belongs to. Documents not yet sent stay with
 * the workspace they were made in (lib/warehouse-queue) and go when it is open again. Cached data
 * and the chats of the old workspace are dropped; the caller sends the user back to the start.
 */
export async function switchWorkspace(companyId: string): Promise<void> {
  const { user, refreshToken } = useAuthStore.getState();
  if (!user || !refreshToken) throw new Error('Sign in again to switch workspaces.');
  const res = await api.post('/auth/mobile/workspaces/switch', { companyId, refreshToken });
  await clearQueryCache();
  clearWorkspaceChat();
  // "Plan ended" was about the company being left.
  useAccessStore.getState().dismissReadOnly();
  await storeSignedInSession(res.data, { fresh: false });
  // The next sign-in on this phone opens this one (P7).
  await setPhoneWorkspace(user.id, companyId);
}

/**
 * Invitations in the phone app (mobile roadmap A9/P8). The preview is the website's; a new
 * person accepts with a password (or Google); a signed-in person with the invited email joins.
 */
export type InvitePreview = {
  accountExists: boolean;
  email: string;
  name: string | null;
  roleName: string;
  shopName: string | null;
  companyName: string | null;
  inviterName: string | null;
  expiresAt: string;
};

export async function getInvitePreview(token: string): Promise<InvitePreview> {
  const res = await api.get('/auth/invite', { params: { token } });
  const data = unwrapData<InvitePreview>(res.data);
  if (!data?.email) throw new Error('Unexpected response');
  return data;
}

export async function acceptInvite(token: string, name: string, password: string): Promise<void> {
  const res = await api.post('/auth/mobile/invite/accept', { token, name, password }, { headers: await deviceTokenHeaders() });
  await storeSignedInSession(res.data);
}

export async function joinInvite(token: string): Promise<void> {
  const { user, refreshToken } = useAuthStore.getState();
  if (!user || !refreshToken) throw new Error('Sign in again to join.');
  const res = await api.post('/auth/mobile/invite/join', { token, refreshToken });
  await clearQueryCache();
  clearWorkspaceChat();
  useAccessStore.getState().dismissReadOnly();
  await storeSignedInSession(res.data, { fresh: false });
  await setPhoneWorkspace(user.id, useAuthStore.getState().user?.companyId);
}

/**
 * A sign-out the person asked for: the session ends and their forms, sent documents and files leave
 * the phone. What the server has not answered for is kept for them unless they chose to delete it.
 */
export async function logoutSession(options: { unsent?: UnsentChoice } = {}): Promise<void> {
  const { refreshToken, accessToken, user } = useAuthStore.getState();
  // Remove this handset's push registration first, while still authenticated,
  // so the next user on this phone does not get this account's notifications.
  if (accessToken) await unregisterCurrentDevice();
  try {
    if (accessToken && refreshToken) {
      await api.post('/auth/mobile/logout', { refreshToken });
    }
  } catch {
    // ignore revoke errors
  }
  // The server forgets this phone's step-up key on sign-out; the phone forgets it too.
  await clearStepUp(user?.id);
  applyAccessToken(null);
  // Before the sign-in screen appears, so it does not fill in who just left.
  await clearEmailHint();
  useSignInStore.getState().clear();
  // Cached company data and notifications belong to the user signing out.
  await clearLocalSession();
  await removePersonalData(user?.id, options.unsent ?? 'keep');
}

/**
 * The last step of "Forgot password": the phone app's own route sets the password and signs in, or
 * hands back the two-step challenge. The server has then ended the account's earlier sign-ins.
 */
export async function completePasswordReset(email: string, otp: string, newPassword: string): Promise<LoginResult> {
  const res = await api.post('/auth/mobile/password-reset/complete', { email, otp, newPassword }, { headers: await deviceTokenHeaders() });
  const challenge = extractMfaChallenge(res.data);
  // Settings opens this screen too: whoever is signed in here goes before the new sign-in.
  const before = useAuthStore.getState().user;
  if (before && before.email?.toLowerCase() !== email.toLowerCase()) {
    await logoutSession();
  } else if (before) {
    // The same account: its sign-in on the server is already over.
    await clearStepUp(before.id);
    applyAccessToken(null);
    await clearLocalSession();
  }
  if (challenge) return { status: 'mfa-required', challenge };
  await storeSignedInSession(res.data);
  return { status: 'signed-in' };
}
