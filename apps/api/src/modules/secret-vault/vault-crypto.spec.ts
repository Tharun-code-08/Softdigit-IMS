import { randomBytes } from 'crypto';
import { plaintextCredentialFindings, resolveSecretRefs } from './secret-vault.service';
import { isMarkOf, keyringFromEnv, markValue, openSecret, rewrapSecret, sealSecret, VaultUnavailableError } from './vault-crypto';

const k1 = randomBytes(32).toString('base64');
const k2 = randomBytes(32).toString('base64');
const ring = (active = 'k1', keys = `k1:${k1}`) => keyringFromEnv({ SECRET_VAULT_KEYS: keys, SECRET_VAULT_ACTIVE_KEY: active });

describe('vault crypto (envelope encryption)', () => {
  it('seals and opens a value; the stored form holds no plaintext', () => {
    const sealed = sealSecret(ring(), 'co-a', 'ERP_TOKEN', 'sk_live_123');
    expect(JSON.stringify(sealed)).not.toContain('sk_live_123');
    expect(sealed.kekId).toBe('k1');
    expect(openSecret(ring(), 'co-a', 'ERP_TOKEN', sealed)).toBe('sk_live_123');
  });

  it('uses a fresh data key and IV every time', () => {
    const a = sealSecret(ring(), 'co-a', 'X', 'same');
    const b = sealSecret(ring(), 'co-a', 'X', 'same');
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.wrappedKey).not.toBe(b.wrappedKey);
  });

  it('will not open under another company, name, or key id (bound by AAD)', () => {
    const sealed = sealSecret(ring(), 'co-a', 'ERP_TOKEN', 'v');
    expect(() => openSecret(ring(), 'co-b', 'ERP_TOKEN', sealed)).toThrow(VaultUnavailableError);
    expect(() => openSecret(ring(), 'co-a', 'OTHER', sealed)).toThrow(VaultUnavailableError);
    const twoKeys = ring('k1', `k1:${k1},k2:${k1}`);
    expect(() => openSecret(twoKeys, 'co-a', 'ERP_TOKEN', { ...sealed, kekId: 'k2' })).toThrow(VaultUnavailableError);
  });

  it('marks a value so that it is known again and cannot be read, also after the active key changed', () => {
    const mark = markValue(ring(), 'co-a', 'X', '100000000001');
    expect(mark).not.toContain('100000000001');
    const both = ring('k2', `k1:${k1},k2:${k2}`);
    expect([isMarkOf(both, 'co-a', 'X', '100000000001', mark), isMarkOf(both, 'co-a', 'X', '100000000002', mark)]).toEqual([true, false]);
    expect([isMarkOf(both, 'co-b', 'X', '100000000001', mark), isMarkOf(both, 'co-a', 'Y', '100000000001', mark)]).toEqual([false, false]);
    // Its key is gone: nobody can say.
    expect(isMarkOf(ring('k2', `k2:${k2}`), 'co-a', 'X', '100000000001', mark)).toBeNull();
  });

  it('detects tampering', () => {
    const sealed = sealSecret(ring(), 'co-a', 'X', 'value');
    const [iv, tag, data] = sealed.ciphertext.split('.');
    const flipped = Buffer.from(data, 'base64url');
    flipped[0] ^= 1;
    expect(() => openSecret(ring(), 'co-a', 'X', { ...sealed, ciphertext: [iv, tag, flipped.toString('base64url')].join('.') })).toThrow(VaultUnavailableError);
  });

  it('rotates the master key: re-wraps to the active key, still readable, old key removable', () => {
    const old = sealSecret(ring(), 'co-a', 'X', 'value');
    const both = ring('k2', `k1:${k1},k2:${k2}`);
    const moved = rewrapSecret(both, 'co-a', 'X', old);
    expect(moved.kekId).toBe('k2');
    expect(openSecret(ring('k2', `k2:${k2}`), 'co-a', 'X', moved)).toBe('value');
    expect(() => openSecret(ring('k2', `k2:${k2}`), 'co-a', 'X', old)).toThrow(/no longer configured/);
  });

  it('refuses a missing or malformed keyring', () => {
    expect(() => keyringFromEnv({})).toThrow(/not configured/);
    expect(() => keyringFromEnv({ SECRET_VAULT_KEYS: 'k1:short' })).toThrow(/32 bytes/);
    expect(() => keyringFromEnv({ SECRET_VAULT_KEYS: `k1:${k1}`, SECRET_VAULT_ACTIVE_KEY: 'k9' })).toThrow(/not in SECRET_VAULT_KEYS/);
    expect(keyringFromEnv({ SECRET_VAULT_KEYS: `k1:${k1},k2:${k2}` }).activeId).toBe('k2');
  });
});

describe('secret references', () => {
  it('fills every {{secret:NAME}} in a value, once per name', async () => {
    const reveal = jest.fn(async (name: string) => `<${name}>`);
    expect(await resolveSecretRefs('Bearer {{secret:A}} / {{secret:B}} / {{secret:A}}', reveal)).toBe('Bearer <A> / <B> / <A>');
    expect(reveal).toHaveBeenCalledTimes(2);
  });

  it('finds plaintext credentials in webhook headers and URLs, and accepts references', () => {
    expect(plaintextCredentialFindings({ url: 'https://h.test/x', headers: { Authorization: 'Bearer abc', 'X-Api-Key': 'k', 'Content-Type': 'application/json' } })).toEqual([
      'header Authorization',
      'header X-Api-Key',
    ]);
    expect(plaintextCredentialFindings({ url: 'https://h.test/x?token=abc&page=2' })).toEqual(['query parameter token']);
    expect(plaintextCredentialFindings({ url: 'https://u:p@h.test/x' })).toEqual(['credentials in the URL']);
    expect(plaintextCredentialFindings({ url: 'https://h.test/x?api_key={{secret:K}}', headers: { Authorization: 'Bearer {{secret:ERP}}' } })).toEqual([]);
  });
});
