import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Envelope encryption for the tenant secret vault (#195).
 *
 * Each secret value is sealed with its own random 256-bit data key (AES-256-GCM).
 * The data key is wrapped (AES-256-GCM) by a vault master key (KEK) chosen from
 * the keyring. Both seals carry the company id, secret name and KEK id as
 * additional authenticated data, so a ciphertext moved to another tenant or
 * name, or a wrapped key presented under another KEK id, fails to open.
 *
 * Keyring: SECRET_VAULT_KEYS="k1:<base64 32 bytes>,k2:<base64 32 bytes>",
 * SECRET_VAULT_ACTIVE_KEY=k2. New and rotated secrets use the active key; older
 * keys stay readable until every secret is re-wrapped (rewrap()).
 */

export class VaultUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultUnavailableError';
  }
}

export type Keyring = { readonly activeId: string; readonly keys: ReadonlyMap<string, Buffer> };

export function keyringFromEnv(env: NodeJS.ProcessEnv = process.env): Keyring {
  const raw = env.SECRET_VAULT_KEYS?.trim();
  if (!raw) throw new VaultUnavailableError('The secret vault is not configured (SECRET_VAULT_KEYS)');
  const keys = new Map<string, Buffer>();
  for (const entry of raw.split(',').map((e) => e.trim()).filter(Boolean)) {
    const sep = entry.indexOf(':');
    const id = entry.slice(0, sep).trim();
    const key = Buffer.from(entry.slice(sep + 1).trim(), 'base64');
    if (sep <= 0 || !/^[A-Za-z0-9_-]{1,32}$/.test(id) || key.length !== 32) {
      throw new VaultUnavailableError('SECRET_VAULT_KEYS entries must be "<id>:<base64 of 32 bytes>"');
    }
    keys.set(id, key);
  }
  const activeId = env.SECRET_VAULT_ACTIVE_KEY?.trim() || [...keys.keys()].at(-1)!;
  if (!keys.has(activeId)) throw new VaultUnavailableError(`SECRET_VAULT_ACTIVE_KEY "${activeId}" is not in SECRET_VAULT_KEYS`);
  return { activeId, keys };
}

const aad = (companyId: string, name: string, kekId: string, part: 'dek' | 'value') =>
  Buffer.from(`softdigit-vault-v1|${part}|${companyId}|${name}|${kekId}`);

function seal(key: Buffer, plaintext: Buffer, additional: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(additional);
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

function open(key: Buffer, sealed: string, additional: Buffer): Buffer {
  const [iv, tag, data] = sealed.split('.').map((p) => Buffer.from(p ?? '', 'base64url'));
  if (!iv?.length || !tag?.length || !data) throw new VaultUnavailableError('Stored secret is malformed');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAAD(additional);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(data), decipher.final()]);
  } catch {
    throw new VaultUnavailableError('Stored secret could not be decrypted');
  }
}

export type SealedSecret = { kekId: string; wrappedKey: string; ciphertext: string };

export function sealSecret(keyring: Keyring, companyId: string, name: string, value: string): SealedSecret {
  const dek = randomBytes(32);
  try {
    const kekId = keyring.activeId;
    return {
      kekId,
      wrappedKey: seal(keyring.keys.get(kekId)!, dek, aad(companyId, name, kekId, 'dek')),
      ciphertext: seal(dek, Buffer.from(value, 'utf8'), aad(companyId, name, kekId, 'value')),
    };
  } finally {
    dek.fill(0);
  }
}

function unwrapKey(keyring: Keyring, companyId: string, name: string, sealed: SealedSecret): Buffer {
  const kek = keyring.keys.get(sealed.kekId);
  if (!kek) throw new VaultUnavailableError(`Vault key "${sealed.kekId}" is no longer configured`);
  return open(kek, sealed.wrappedKey, aad(companyId, name, sealed.kekId, 'dek'));
}

export function openSecret(keyring: Keyring, companyId: string, name: string, sealed: SealedSecret): string {
  const dek = unwrapKey(keyring, companyId, name, sealed);
  try {
    return open(dek, sealed.ciphertext, aad(companyId, name, sealed.kekId, 'value')).toString('utf8');
  } finally {
    dek.fill(0);
  }
}

const markWith = (kek: Buffer, companyId: string, name: string, value: string) =>
  createHmac('sha256', createHmac('sha256', kek).update('softdigit-vault-mark-v1').digest()).update([companyId, name, value].join('|')).digest();

/** By this a value can be known again later, and not be read: a keyed hash, with the id of its key. */
export const markValue = (keyring: Keyring, companyId: string, name: string, value: string): string =>
  `${keyring.activeId}.${markWith(keyring.keys.get(keyring.activeId)!, companyId, name, value).toString('base64url')}`;

/** Whether the mark was made from this value. Null when its key is gone. */
export function isMarkOf(keyring: Keyring, companyId: string, name: string, value: string, mark: string): boolean | null {
  const [kekId, hash] = mark.split('.');
  const kek = keyring.keys.get(kekId);
  if (!kek || !hash) return null;
  const [was, now] = [Buffer.from(hash, 'base64url'), markWith(kek, companyId, name, value)];
  return was.length === now.length && timingSafeEqual(was, now);
}

/** Re-seal under the active master key (after a KEK rotation); the value itself is unchanged. */
export function rewrapSecret(keyring: Keyring, companyId: string, name: string, sealed: SealedSecret): SealedSecret {
  return sealSecret(keyring, companyId, name, openSecret(keyring, companyId, name, sealed));
}
