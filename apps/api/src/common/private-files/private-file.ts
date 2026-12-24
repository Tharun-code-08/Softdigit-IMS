import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { keyringFromEnv, openSecret, sealSecret, type SealedSecret } from '../../modules/secret-vault/vault-crypto';

const CIPHER = 'aes-256-gcm';
const [IV_BYTES, TAG_BYTES] = [12, 16];

/** What the seal of a key is bound to, so the key of another file does not open. */
export type FileOf = { companyId: string; name: string };

/**
 * Encrypted, so the file is private in whatever store is set up. Each file has a key of its own, and only that lies under
 * the key of the vault: when that one changes, no file has to be written again.
 */
export function sealFile({ companyId, name }: FileOf, content: Buffer): { file: Buffer; key: SealedSecret } {
  const [key, iv] = [randomBytes(32), randomBytes(IV_BYTES)];
  const cipher = createCipheriv(CIPHER, key, iv);
  const body = Buffer.concat([cipher.update(content), cipher.final()]);
  return { file: Buffer.concat([iv, cipher.getAuthTag(), body]), key: sealSecret(keyringFromEnv(), companyId, name, key.toString('base64')) };
}

export function openFile({ companyId, name }: FileOf, file: Buffer, sealed: SealedSecret): Buffer {
  const key = Buffer.from(openSecret(keyringFromEnv(), companyId, name, sealed), 'base64');
  const decipher = createDecipheriv(CIPHER, key, file.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
  decipher.setAuthTag(file.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(file.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
}
