/**
 * Step-up rules (mobile roadmap P10), with no React Native imports so they run in Node tests. The
 * server decides when a pass is needed and checks every signature; these build what the phone
 * signs, recognise the server's "confirm it's you" answer, and keep a pass while it is good.
 */

/** What the phone signs: the same text the server checks (api auth/step-up.service.ts). */
export function stepUpMessage(nonce: string, userId: string, deviceId: string): Uint8Array {
  return new TextEncoder().encode(`softdigit-step-up\n${nonce}\n${userId}\n${deviceId}`);
}

/** The server's answer when a sensitive action needs a step-up pass. */
export function isStepUpRequired(status: number | undefined, body: unknown): boolean {
  if (status !== 403 || !body || typeof body !== 'object') return false;
  const b = body as { code?: unknown; error?: { code?: unknown } };
  return b.code === 'STEP_UP_REQUIRED' || b.error?.code === 'STEP_UP_REQUIRED';
}

/** The server's code on an error answer (e.g. STEP_UP_NO_KEY, STEP_UP_KEY_NEEDS_CODE). */
export function errorCode(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { code?: unknown; error?: { code?: unknown } };
  const value = b.error?.code ?? b.code;
  return typeof value === 'string' ? value : null;
}

/** GET /me/step-up: how this person can confirm on this phone. */
export type StepUpOptions = { deviceKey: boolean; authenticator: boolean; emailMasked: string; emailCode?: boolean };

/** Which codes the screen may offer. A server that does not say allows the emailed one. */
export function codeWays(options: Pick<StepUpOptions, 'authenticator' | 'emailCode'>): { authenticator: boolean; email: boolean } {
  return { authenticator: options.authenticator === true, email: options.emailCode !== false };
}

export type StepUpPass = { token: string; expiresAt: number; userId: string };

/** A pass is reused while it has more than 20 seconds left, for the same person. */
export function passStillGood(pass: StepUpPass | null, userId: string | null | undefined, nowMs: number): pass is StepUpPass {
  return Boolean(pass && userId && pass.userId === userId && pass.expiresAt - nowMs > 20_000);
}

/** The kept pass where it will do. `fresh`: the person is to confirm this very step, so an earlier confirmation does not count. */
export function keptPass(pass: StepUpPass | null, userId: string, nowMs: number, fresh: boolean): string | null {
  return !fresh && passStillGood(pass, userId, nowMs) ? pass.token : null;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Bytes → base64url without padding (no Buffer on the phone). */
export function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += ALPHABET[n & 63];
  }
  return out;
}

export function fromBase64Url(text: string): Uint8Array {
  const clean = text.replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new Error('Not base64url');
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    const n = chunk.split('').reduce((acc, ch, j) => acc | (ALPHABET.indexOf(ch) << (18 - 6 * j)), 0);
    bytes.push((n >> 16) & 255);
    if (chunk.length > 2) bytes.push((n >> 8) & 255);
    if (chunk.length > 3) bytes.push(n & 255);
  }
  return Uint8Array.from(bytes);
}
