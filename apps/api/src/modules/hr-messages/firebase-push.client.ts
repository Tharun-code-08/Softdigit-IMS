import { createPrivateKey, createSign, type KeyObject } from 'crypto';
import { OPEN } from './push-text';

/**
 * Firebase Cloud Messaging, which brings pushes to the HR app. https://firebase.google.com/docs/cloud-messaging
 * It takes one message in each request. The access to it comes from Google, for an hour, against a request that the key signs.
 */
const ACCESS_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const sendUrl = (projectId: string) => `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;

const SECOND = 1000;
const TIMEOUT = 10 * SECOND;
/** Access is renewed this long before it ends. */
const RENEWED_BEFORE = 300 * SECOND;
/** A phone that is off or has no internet gets it within a day, or not at all. */
const KEPT_FOR = '86400s';

export type FirebaseKey = { projectId: string; email: string; privateKey: KeyObject };
/** `tag`: a message with the same one takes the place of the one before it on the phone. */
export type FirebaseMessage = { token: string; title: string; data: Record<string, string>; tag: string };
/** `gone`: the app is not on that phone any more. */
export type FirebaseResult = { ok: boolean; gone: boolean; error?: string };

/** Nothing can be sent at the moment, to nobody: no answer, no right to send, or too much. */
export class FirebaseAway extends Error {}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** The file of a service account, as it is or as base64. What is wrong is said without a word of it: it is a secret. */
export function readFirebaseKey(text: string): FirebaseKey {
  const file = parsed(text.trim().startsWith('{') ? text : Buffer.from(text, 'base64').toString('utf8'));
  const { project_id: projectId, client_email: email, private_key: pem } = file;
  if (typeof projectId !== 'string' || !/^[a-z0-9-]+$/.test(projectId) || typeof email !== 'string' || !email || typeof pem !== 'string') throw new Error('The key needs project_id, client_email and private_key.');
  try {
    return { projectId, email, privateKey: createPrivateKey(pem) };
  } catch {
    throw new Error('The key has a private_key that cannot be read.');
  }
}

function parsed(text: string): Record<string, unknown> {
  try {
    const file: unknown = JSON.parse(text);
    if (file && typeof file === 'object') return file as Record<string, unknown>;
  } catch {
    // The error would show a part of the key.
  }
  throw new Error('The key is not the JSON file of a service account.');
}

/** Refusals of one message. Any other answer is about all of them. */
const ABOUT_ONE = ['UNREGISTERED', 'INVALID_ARGUMENT', 'SENDER_ID_MISMATCH'];
type Refusal = { error?: { details?: { errorCode?: string }[] } };

export class FirebasePushClient {
  private access: { token: string; endsAt: number } | null = null;

  constructor(
    private readonly key: FirebaseKey,
    private readonly fetchFn: Fetch = fetch as unknown as Fetch,
    private readonly timeout = TIMEOUT,
  ) {}

  async send({ token, title, data, tag }: FirebaseMessage): Promise<FirebaseResult> {
    const message = { token, notification: { title, body: OPEN }, data, android: { priority: 'HIGH', ttl: KEPT_FOR, notification: { tag } } };
    const headers = { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'application/json' };
    const { ok, status, body } = await this.post(sendUrl(this.key.projectId), headers, JSON.stringify({ message }));
    if (ok) return { ok: true, gone: false };
    const error = (body as Refusal | null)?.error?.details?.find(({ errorCode }) => errorCode)?.errorCode;
    if (error && ABOUT_ONE.includes(error)) return { ok: false, gone: error === 'UNREGISTERED', error };
    if (status === 401) this.access = null;
    throw new FirebaseAway(`Firebase answered ${status}${error ? ` ${error}` : ''}`);
  }

  private async accessToken(): Promise<string> {
    if (this.access && this.access.endsAt - RENEWED_BEFORE > Date.now()) return this.access.token;
    const now = Math.floor(Date.now() / SECOND);
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const claims = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: this.key.email, scope: SCOPE, aud: ACCESS_URL, iat: now, exp: now + 3600 })}`;
    const assertion = `${claims}.${createSign('RSA-SHA256').update(claims).sign(this.key.privateKey, 'base64url')}`;
    const asked = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion });
    const { ok, status, body } = await this.post(ACCESS_URL, { 'content-type': 'application/x-www-form-urlencoded' }, asked.toString());
    const { access_token: token, expires_in: seconds } = (body ?? {}) as { access_token?: string; expires_in?: number };
    if (!ok || !token) throw new FirebaseAway(`Google gave no access to Firebase: ${status}`);
    this.access = { token, endsAt: Date.now() + (seconds ?? 0) * SECOND };
    return token;
  }

  private async post(url: string, headers: Record<string, string>, body: string): Promise<{ ok: boolean; status: number; body: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      const answer = await this.fetchFn(url, { method: 'POST', headers, body, signal: controller.signal });
      return { ok: answer.ok, status: answer.status, body: await answer.json().catch(() => null) };
    } catch {
      throw new FirebaseAway(controller.signal.aborted ? 'Firebase did not answer in time' : 'Firebase could not be reached');
    } finally {
      clearTimeout(timer);
    }
  }
}
