import { isStepUpRequired } from '@/lib/auth/step-up-rules';
import axios, { type InternalAxiosRequestConfig } from 'axios';
import Constants from 'expo-constants';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { currentChoice } from '@/store/workingShopStore';
import { shopHeader } from '@/lib/working-shop';
import { clearSession, saveSession } from '@/lib/secure-storage';
import { clearLocalSession, moveToCompany, readAllAnew } from '@/lib/session-cleanup';
import { clientIdentityHeaders } from '@/lib/auth/client-identity';
import { accessStateFromError, signOutReason } from '@/lib/auth/access-state';
import { hasOtherRights, ownerOf } from '@/lib/auth/session-rules';
import { tooOldRefusal } from '@/lib/app-version';
import { useAppGateStore } from '@/store/appGateStore';
import { NotSentError, readableBody } from '@/lib/errors';
import { needsFreshToken } from '@/lib/pdf-rules';
import { hrCodeMark, NO_CODE_TYPED, type HrCodeMark } from '@/lib/hr/hr-code';
import { closeDoorBy, doorCodeOf, HR_CODE_REQUIRED, timesOpened } from '@/lib/hr/hr-door';
import { mayDoLessNow } from '@/lib/hr/hr-refused';
import { useAccessStore } from '@/store/accessStore';
import { currentAppLockHeader } from '@/store/lockStore';

export function getApiOrigin(): string {
  const configured =
    process.env.EXPO_PUBLIC_API_URL?.trim() ||
    (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl?.trim();
  if (!configured) return 'http://localhost:3000';
  if (!__DEV__ && configured.startsWith('http://')) {
    // Bearer and refresh tokens would travel in clear text.
    console.warn('EXPO_PUBLIC_API_URL is not HTTPS in a release build');
  }
  return configured.replace(/\/$/, '');
}

/** The website (EXPO_PUBLIC_WEB_URL, else the live app), for the pages the phone opens there. */
export function getWebOrigin(): string {
  const configured =
    process.env.EXPO_PUBLIC_WEB_URL?.trim() ||
    (Constants.expoConfig?.extra as { webUrl?: string } | undefined)?.webUrl?.trim();
  return (configured || 'https://app.softdigitconsulting.com').replace(/\/$/, '');
}

function apiBaseUrl(): string {
  return `${getApiOrigin()}/api/v1`;
}

type AuthEnvelope = {
  data?: { accessToken?: string; refreshToken?: string; user?: AuthUser };
  accessToken?: string;
  refreshToken?: string;
  user?: AuthUser;
};

export function extractMobileAuthPayload(
  payload: unknown,
): { accessToken: string; refreshToken: string; user: AuthUser } | null {
  const envelope = payload as AuthEnvelope;
  const data = envelope?.data ?? envelope;
  if (
    !data ||
    typeof data.accessToken !== 'string' ||
    typeof data.refreshToken !== 'string' ||
    !data.user
  ) {
    return null;
  }
  return {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    user: data.user,
  };
}

export function getApiBaseUrl(): string {
  return apiBaseUrl();
}

/** Quick check that the phone can reach the API host (no auth). */
export async function testApiConnection(): Promise<{ ok: boolean; message: string }> {
  const origin = getApiOrigin();
  try {
    const res = await axios.get(`${origin}/api/v1/health`, { timeout: 8000 });
    return { ok: res.status >= 200 && res.status < 400, message: `OK (${res.status}) — ${origin}` };
  } catch (err) {
    const ax = err as { message?: string; code?: string };
    return {
      ok: false,
      message: `${ax.code ?? 'ERROR'}: ${ax.message ?? 'failed'} — ${origin}`,
    };
  }
}

export const api = axios.create({
  baseURL: apiBaseUrl(),
  timeout: 30_000,
});

/** The renewal that is under way. */
let refreshPromise: Promise<string | null> | null = null;
/** The move to another company that is under way (`withRenewalToken`). */
let movePromise: Promise<unknown> | null = null;

export function applyAccessToken(accessToken: string | null) {
  if (accessToken) {
    api.defaults.headers.common.Authorization = `Bearer ${accessToken}`;
    return;
  }
  delete api.defaults.headers.common.Authorization;
}

function requestHadAuthorization(config: InternalAxiosRequestConfig | undefined): boolean {
  const h = config?.headers;
  if (!h) return false;
  const auth = (h as { Authorization?: string }).Authorization;
  return typeof auth === 'string' && auth.length > 0;
}

function isPublicAuthEndpoint(config: InternalAxiosRequestConfig | undefined): boolean {
  const path = `${config?.baseURL ?? ''}${config?.url ?? ''}`;
  return (
    path.includes('/auth/mobile/login') ||
    path.includes('/auth/mobile/refresh') ||
    path.includes('/auth/mobile/mfa/login/verify')
  );
}

/**
 * These take the renewal token with them and bring the next one. They never wait for a renewal, and are never the reason for one: the renewal
 * waits for them, or is one itself.
 */
function takesRenewalToken(config: InternalAxiosRequestConfig | undefined): boolean {
  const path = config?.url ?? '';
  return ['/auth/mobile/refresh', '/auth/mobile/workspaces/switch', '/auth/mobile/invite/join'].some((route) => path.endsWith(route));
}

function setRequestAuthorization(config: InternalAxiosRequestConfig | undefined, accessToken: string) {
  if (!config) return;
  config.headers = config.headers ?? {};
  (config.headers as { Authorization?: string }).Authorization = `Bearer ${accessToken}`;
}

/** Waits before the same refresh token is sent again after a 409 (another use of it was still being handled). */
const REFRESH_CONFLICT_WAITS_MS = [300, 1_000];

/**
 * The refresh request. A 409 does not end the sign-in: the same token is sent again. A token whose
 * answer was lost is simply sent again by the next refresh, so nothing is kept for that here.
 */
async function postRefresh(refreshToken: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await api.post('/auth/mobile/refresh', { refreshToken });
    } catch (error) {
      if (statusOf(error) !== 409 || attempt >= REFRESH_CONFLICT_WAITS_MS.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, REFRESH_CONFLICT_WAITS_MS[attempt]));
    }
  }
}

const statusOf = (error: unknown): number | undefined => (error as { response?: { status?: number } } | null)?.response?.status;

/** Ends the sign-in on this phone. The pages go to the sign-in screen by themselves. */
async function endSession(reason?: string | null): Promise<void> {
  if (reason) useAccessStore.getState().setSignedOutReason(reason);
  applyAccessToken(null);
  await clearLocalSession();
}

/**
 * Writes the session that is open now to the phone. Somebody can sign out, or in, while it is being written: then that is what has to
 * stand there in the end.
 */
async function keepSession(): Promise<void> {
  for (;;) {
    const { accessToken, refreshToken, user } = useAuthStore.getState();
    if (accessToken && refreshToken && user) await saveSession(accessToken, refreshToken, JSON.stringify(user));
    else await clearSession();
    const now = useAuthStore.getState();
    if (now.accessToken === accessToken && now.user === user) return;
  }
}

/**
 * Who asked is not always who is there when the answer comes: they can have signed out meanwhile, and somebody else can be signed in. Then
 * the answer is nobody's: it opens nothing, and it ends nothing.
 */
async function renewSession(): Promise<string | null> {
  if (movePromise) {
    const { refreshToken: before } = useAuthStore.getState();
    await movePromise.catch(() => undefined);
    const { refreshToken, accessToken } = useAuthStore.getState();
    // The move has brought new tokens.
    if (refreshToken !== before) return accessToken;
  }
  const { refreshToken, accessToken, user } = useAuthStore.getState();
  if (!refreshToken) {
    if (accessToken) await endSession();
    return null;
  }
  const isStillOpen = () => useAuthStore.getState().refreshToken === refreshToken;
  let answer: unknown;
  try {
    answer = (await postRefresh(refreshToken)).data;
  } catch (error) {
    const status = statusOf(error);
    const body = (error as { response?: { data?: unknown } }).response?.data;
    // Only a refusal ends the sign-in. Without an answer, or after a fault of the server, it stays, so that work goes on once the connection is back.
    // What is about the account, such as a company that is suspended, has been seen to where every refusal is (applyAccessState).
    if ((status === 401 || status === 403) && !accessStateFromError(status, body) && isStillOpen()) await endSession(signOutReason(status, body));
    throw error;
  }
  const renewed = extractMobileAuthPayload(answer);
  // Not from the server, such as the page on which a public network asks for a sign-in of its own.
  if (!renewed) throw new Error('The sign-in could not be renewed.');
  const open = () => {
    applyAccessToken(renewed.accessToken);
    useAuthStore.getState().setSession(renewed.accessToken, renewed.refreshToken, renewed.user);
  };
  let isOpened = isStillOpen();
  if (isOpened && ownerOf(renewed.user) !== ownerOf(user)) isOpened = await moveToCompany(renewed.user, open, isStillOpen);
  else if (isOpened) {
    const choice = currentChoice(user);
    open();
    // The chosen shop was taken from them, and they have been moved to another one just now (lib/working-shop-move). That reads everything anew itself, once the
    // pages are drawn for it: at once, the answers about the new shop would be put down under the name of the old one.
    const isMoved = currentChoice(renewed.user) !== choice;
    if (!isMoved && user && hasOtherRights(user, renewed.user)) readAllAnew();
  }
  if (!isOpened) throw new Error('This sign-in is not open any more.');
  // A phone that cannot write goes on with it.
  await keepSession().catch(() => undefined);
  return renewed.accessToken;
}

/**
 * The only way to renew the sign-in. Every caller (the 401 interceptor, the start of the app) shares one request.
 *
 * This matters because each renewal token is good for one renewal: the server takes a second use for theft, and ends every sign-in of the
 * person. Of two renewals with the same token the phone could also keep the older answer, whose token is no longer the one.
 *
 * Resolves to the new access token, or to null when there is nothing to renew. A refusal signs the person out here, with the reason, and rejects
 * like a lost answer does.
 */
export function refreshSessionOnce(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = renewSession().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

/**
 * For a request that takes the renewal token with it and brings the next one, such as a move to another company: one at a time with the
 * renewals. `send` also puts the new session in place, as a renewal that waits for it goes by what is there then.
 */
export async function withRenewalToken(send: (refreshToken: string) => Promise<void>): Promise<void> {
  const once = async () => {
    for (let isRenewed = false; ; ) {
      const running: Promise<unknown> | null = refreshPromise ?? movePromise;
      if (running) await running.catch(() => undefined);
      else if (!isRenewed && needsFreshToken(useAuthStore.getState().accessToken)) {
        // Before, as it cannot be renewed once the request is on its way. Once, as by a clock that is ahead every token has run out.
        isRenewed = true;
        await refreshSessionOnce();
      } else break;
    }
    const { refreshToken } = useAuthStore.getState();
    if (!refreshToken) throw new NotSentError('Sign in again, then try again.');
    const move = send(refreshToken);
    movePromise = move;
    try {
      await move;
    } finally {
      movePromise = null;
    }
  };
  try {
    await once();
  } catch (error) {
    if (statusOf(error) !== 401) throw error;
    // The clock of this phone is behind, or the sign-in has ended: the renewal tells.
    if (!(await refreshSessionOnce().catch(() => null))) throw error;
    await once();
  }
}

/** What the app notes on a request for when it is refused. */
type NotedRequest = InternalAxiosRequestConfig & {
  __isRetry?: boolean;
  /** Who asked, in which company (lib/auth/session-rules). It stays when the request is sent again. */
  __askedBy?: string;
  __stepUpRetry?: boolean;
  __hrCodeRetry?: boolean;
  /** How often HR had opened when it was sent (lib/hr/hr-door). */
  __hrSentAt?: number;
  /** Who sent it, and how many codes had been typed by then (lib/hr/hr-code). */
  __hrCodeMark?: HrCodeMark;
};

const nowSignedIn = () => ownerOf(useAuthStore.getState().user);
/** Nothing of it was saved, and it is not for whoever is there now. */
const SIGN_IN_CHANGED = 'You have signed out or changed the company meanwhile. Please try again.';

/**
 * A page waits for nothing when the app opens, but a request whose token has run out waits here for the renewal that is under way, or each would be
 * refused first. It never starts one: by a clock that is ahead every token has run out.
 */
async function waitForRenewal(config: InternalAxiosRequestConfig): Promise<void> {
  if (!refreshPromise || takesRenewalToken(config) || isPublicAuthEndpoint(config)) return;
  const { accessToken } = useAuthStore.getState();
  if (accessToken && needsFreshToken(accessToken)) await refreshPromise.catch(() => undefined);
}

api.interceptors.request.use(async (config) => {
  const noted = config as NotedRequest;
  config.headers = config.headers ?? {};
  const headers = config.headers as Record<string, string>;
  // As it is when the page asks, and not once it was waited for or is sent again: the answer stands under the shop it was asked for.
  if (noted.__askedBy === undefined) {
    noted.__askedBy = nowSignedIn();
    const { user } = useAuthStore.getState();
    // The shop that the person works in, unless the request is about another one (`X-Shop-Id` of its own).
    const shop = shopHeader(user, currentChoice(user));
    if (shop && !headers['X-Shop-Id']) headers['X-Shop-Id'] = shop;
  }
  await waitForRenewal(config);
  headers['x-request-id'] = `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  // The phone-app identity on every request: the server binds the session to this device.
  Object.assign(headers, await clientIdentityHeaders());
  // Whether this phone locks itself; when it cannot, the server applies the idle sign-out (P2).
  headers['X-App-Lock'] = currentAppLockHeader();
  // The network client of the phone keeps no answer by itself. What the app keeps is said in lib/persisted-keys.
  headers['Cache-Control'] = 'no-store';
  // After everything that was waited for. What somebody has asked for, or typed, never goes out under the name of another one, or into another company.
  if (noted.__askedBy !== nowSignedIn()) throw new NotSentError(SIGN_IN_CHANGED);
  const { accessToken: token } = useAuthStore.getState();
  if (token) headers.Authorization = `Bearer ${token}`;
  // The client has that of whoever was signed in last.
  else delete headers.Authorization;
  noted.__hrSentAt = timesOpened();
  noted.__hrCodeMark = hrCodeMark();
  return config;
});

/**
 * Step-up (mobile roadmap P10): a sensitive action the server answers with "confirm it's you" is
 * confirmed once (fingerprint / face / PIN, or a code) and retried with the pass. The handler is
 * set by lib/auth/step-up (kept out of this file to avoid an import cycle).
 */
let stepUpHandler: (() => Promise<string | null>) | null = null;
export function setStepUpHandler(handler: () => Promise<string | null>): void {
  stepUpHandler = handler;
}

/**
 * Steps of HR that need a code typed in the last minutes (HR_CODE_REQUIRED). The handler asks for it and answers true
 * once the server has taken it; the request is then sent again, one time. Without a handler the page gets the refusal.
 */
type HrCodeHandler = (mark: HrCodeMark) => Promise<boolean>;
let hrCodeHandler: HrCodeHandler | null = null;
export function setHrCodeHandler(handler: HrCodeHandler | null): void {
  hrCodeHandler = handler;
}

/** Asks anew how HR stands for this sign-in. Set by hooks/use-hr-access (kept out of this file to avoid an import cycle). */
type HrAsker = () => Promise<unknown>;
let hrAsker: HrAsker | null = null;
export function setHrAsker(asker: HrAsker | null): void {
  hrAsker = asker;
}
/** The sign-in names the role and the rights, and the answer about HR what the person can change. */
async function askWhatTheyMayDo(): Promise<void> {
  await refreshSessionOnce().catch(() => null);
  await hrAsker?.().catch(() => undefined);
}

/** Open to everybody who works for HR: who is refused here no longer does. */
const OPEN_TO_HR: ReadonlySet<string | undefined> = new Set(['/me/config', '/auth/hr-access']);

/** Account-level refusals (no workspace, set-up pending, plan ended) handled app-wide. `path`: what was asked for. */
async function applyAccessState(status: number | undefined, body: unknown, path: string | undefined): Promise<void> {
  const state = accessStateFromError(status, body);
  if (!state) return;
  if (state.kind === 'read-only') {
    useAccessStore.getState().markReadOnly();
    return;
  }
  if (state.kind === 'staff-only') {
    const user = useAuthStore.getState().user;
    if (!user?.companyId) return;
    // Somebody who works for HR is refused outside HR in the same words: one page, never the whole app.
    if (!user.isHr) useAccessStore.getState().markStaffOnly(user.companyId);
    // Their role or the HR mark has changed since this phone last heard: a renewed sign-in says who they are now. Not waited
    // for, as its own request comes through here too.
    else if (user.role !== 'STAFF' || OPEN_TO_HR.has(path)) void refreshSessionOnce().catch(() => undefined);
    return;
  }
  if (state.kind === 'onboarding') {
    const auth = useAuthStore.getState();
    if (!auth.user || auth.user.onboardingStage === state.stage) return;
    auth.setOnboardingStage(state.stage);
    await keepSession();
    return;
  }
  // No workspace any more, or the workspace is suspended: nothing in the app can work, so sign out and say why.
  if (useAuthStore.getState().accessToken) await endSession(state.message);
}

api.interceptors.response.use(
  (res) => {
    // Read for a page of somebody who is gone: in the memory of the app it would stand as the answer to whoever is there now.
    if (res.config.method === 'get' && (res.config as NotedRequest).__askedBy !== nowSignedIn()) throw new NotSentError(SIGN_IN_CHANGED);
    return res;
  },
  async (error) => {
    const status = error.response?.status;
    const original = error.config as NotedRequest | undefined;
    // A request for a file gets its refusal as bytes too. Read here once, for everybody below and for the page.
    if (error.response) error.response.data = readableBody(error.response.data);
    // This build is too old: the update screen covers the app. The sign-in stays.
    const tooOld = tooOldRefusal(status, error.response?.data);
    if (tooOld) useAppGateStore.getState().refuse(tooOld.minimumVersion);
    // Nothing was sent, or whoever asked is gone: it says nothing about who is there now, and is not sent again for them.
    if (!original || original.__askedBy !== nowSignedIn()) return Promise.reject(error);
    await applyAccessState(status, error.response?.data, original.url).catch(() => undefined);

    if (!original.__stepUpRetry && stepUpHandler && isStepUpRequired(status, error.response?.data)) {
      original.__stepUpRetry = true;
      const pass = await stepUpHandler().catch(() => null);
      if (pass) {
        original.headers = original.headers ?? {};
        (original.headers as Record<string, string>)['X-Step-Up'] = pass;
        return api.request(original);
      }
    }

    const doorCode = doorCodeOf(error);
    if (doorCode === HR_CODE_REQUIRED) {
      if (!original.__hrCodeRetry && hrCodeHandler) {
        const goesOn = await hrCodeHandler(original.__hrCodeMark ?? hrCodeMark()).catch(() => false);
        if (goesOn) {
          original.__hrCodeRetry = true;
          // Typing the code can take longer than the step-up pass or the sign-in's token lasts.
          original.__stepUpRetry = false;
          original.__isRetry = false;
          return api.request(original);
        }
        error.response.data = { success: false, error: { code: HR_CODE_REQUIRED, message: NO_CODE_TYPED } };
      }
    } else if (doorCode) closeDoorBy(doorCode, original.__hrSentAt);
    // Not waited for, as its own requests come through here too.
    else if (mayDoLessNow(error, original.url)) void askWhatTheyMayDo();

    if (status === 401 && !original.__isRetry && requestHadAuthorization(original) && !isPublicAuthEndpoint(original) && !takesRenewalToken(original)) {
      original.__isRetry = true;
      // The token can have been renewed while this request was on its way. A refusal of the renewal signs out there; without an answer the
      // sign-in stays, and the page hears of the refusal of its own request.
      const { accessToken } = useAuthStore.getState();
      const newToken = accessToken && original.headers.Authorization !== `Bearer ${accessToken}` ? accessToken : await refreshSessionOnce().catch(() => null);
      if (newToken) {
        setRequestAuthorization(original, newToken);
        return api.request(original);
      }
    }
    return Promise.reject(error);
  },
);
