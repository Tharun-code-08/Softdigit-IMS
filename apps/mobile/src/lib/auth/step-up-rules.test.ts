import { createPublicKey, randomBytes, verify } from 'crypto';
import nacl from 'tweetnacl';
import { describe, expect, it } from 'vitest';
import { codeWays, errorCode, fromBase64Url, isStepUpRequired, keptPass, passStillGood, stepUpMessage, toBase64Url } from './step-up-rules';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

describe('Step-up on the phone (mobile P10)', () => {
  it('a phone signature (tweetnacl) verifies the way the server checks it (Node crypto, same message)', () => {
    const seed = Uint8Array.from(randomBytes(32));
    const { publicKey, secretKey } = nacl.sign.keyPair.fromSeed(seed);
    const message = stepUpMessage('nonce-abc', 'user-1', 'device-1');
    expect(Buffer.from(message).toString('utf8')).toBe('softdigit-step-up\nnonce-abc\nuser-1\ndevice-1');
    const signature = toBase64Url(nacl.sign.detached(message, secretKey));
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(fromBase64Url(toBase64Url(publicKey)))]), format: 'der', type: 'spki' });
    expect(verify(null, Buffer.from(message), key, Buffer.from(signature, 'base64url'))).toBe(true);
    // Another phone or person in the message: refused.
    expect(verify(null, Buffer.from(stepUpMessage('nonce-abc', 'user-1', 'device-2')), key, Buffer.from(signature, 'base64url'))).toBe(false);
    expect(toBase64Url(publicKey)).toHaveLength(43);
    expect(signature).toHaveLength(86);
  });

  it('base64url matches Node for every length', () => {
    for (let n = 0; n < 40; n++) {
      const bytes = Uint8Array.from(randomBytes(n));
      expect(toBase64Url(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
      expect(Array.from(fromBase64Url(toBase64Url(bytes)))).toEqual(Array.from(bytes));
    }
    expect(() => fromBase64Url('not base64!')).toThrow();
  });

  it('offers the emailed code only when the server allows it', () => {
    expect(codeWays({ authenticator: true, emailCode: false })).toEqual({ authenticator: true, email: false });
    expect(codeWays({ authenticator: false, emailCode: true })).toEqual({ authenticator: false, email: true });
    expect(codeWays({ authenticator: true })).toEqual({ authenticator: true, email: true });
  });

  it('recognises the server asking to confirm, and its other codes', () => {
    expect(isStepUpRequired(403, { success: false, error: { code: 'STEP_UP_REQUIRED' } })).toBe(true);
    expect(isStepUpRequired(403, { code: 'STEP_UP_REQUIRED' })).toBe(true);
    expect(isStepUpRequired(403, { error: { code: 'FORBIDDEN' } })).toBe(false);
    expect(isStepUpRequired(401, { code: 'STEP_UP_REQUIRED' })).toBe(false);
    expect(errorCode({ error: { code: 'STEP_UP_NO_KEY' } })).toBe('STEP_UP_NO_KEY');
    expect(errorCode(null)).toBeNull();
  });

  it('reuses a pass while it has more than 20 seconds left, for the same person only', () => {
    const now = 1_000_000;
    const pass = { token: 't', expiresAt: now + 60_000, userId: 'u1' };
    expect(passStillGood(pass, 'u1', now)).toBe(true);
    expect(passStillGood(pass, 'u2', now)).toBe(false);
    expect(passStillGood(pass, 'u1', now + 45_000)).toBe(false);
    expect(passStillGood(null, 'u1', now)).toBe(false);
  });

  it('asks anew for a step that is confirmed each time, whatever pass there is', () => {
    const pass = { token: 't', expiresAt: 1_060_000, userId: 'u1' };
    expect([keptPass(pass, 'u1', 1_000_000, false), keptPass(pass, 'u1', 1_000_000, true)]).toEqual(['t', null]);
    expect([keptPass(pass, 'u2', 1_000_000, false), keptPass(null, 'u1', 1_000_000, false)]).toEqual([null, null]);
  });
});
