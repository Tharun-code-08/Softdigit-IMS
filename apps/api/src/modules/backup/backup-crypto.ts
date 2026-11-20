import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const MAGIC = Buffer.from('SDIMS-BACKUP-1\0');
export type BackupKeyRing = { active: string; keys: Record<string, string> };
function keyFor(ring: BackupKeyRing, id: string) {
  const encoded = ring.keys[id];
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) throw new Error('Backup encryption key is unavailable or invalid');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) throw new Error('Backup encryption requires a 256-bit key');
  return key;
}
export const isEncryptedBackup = (buffer: Buffer) => buffer.subarray(0, MAGIC.length).equals(MAGIC);
export function encryptBackup(plain: Buffer, ring: BackupKeyRing): Buffer {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(ring.active)) throw new Error('Invalid backup key version');
  const id = Buffer.from(ring.active);
  const header = Buffer.concat([MAGIC, Buffer.from([id.length]), id]);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(ring, ring.active), nonce);
  cipher.setAAD(header);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([header, nonce, cipher.getAuthTag(), encrypted]);
}
export function decryptBackup(buffer: Buffer, ring: BackupKeyRing): Buffer {
  if (!isEncryptedBackup(buffer)) throw new Error('Not an encrypted backup');
  const length = buffer[MAGIC.length];
  const end = MAGIC.length + 1 + length;
  if (!length || length > 64 || buffer.length < end + 29) throw new Error('Invalid encrypted backup header');
  const id = buffer.subarray(MAGIC.length + 1, end).toString();
  const decipher = createDecipheriv('aes-256-gcm', keyFor(ring, id), buffer.subarray(end, end + 12), { authTagLength: 16 });
  decipher.setAAD(buffer.subarray(0, end));
  decipher.setAuthTag(buffer.subarray(end + 12, end + 28));
  return Buffer.concat([decipher.update(buffer.subarray(end + 28)), decipher.final()]);
}
