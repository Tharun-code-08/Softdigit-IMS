import { constants, createCipheriv, createDecipheriv, privateDecrypt } from 'crypto';

/**
 * The encryption of a WhatsApp Flow endpoint (Meta's "Implementing the endpoint"): each request carries a one-time AES
 * key sealed with the endpoint's RSA public key (RSA-OAEP with SHA-256), and the body is AES-GCM encrypted with a 16-byte
 * tag at its end. The reply is encrypted with the same key and the request's IV with every byte flipped. Pure, tested in
 * flow-crypto.spec.ts with a generated key pair.
 */
export class FlowDecryptionError extends Error {
  constructor(message = 'The Flow request could not be decrypted') {
    super(message);
    this.name = 'FlowDecryptionError';
  }
}

/** The three base64 fields of a Flow endpoint request. */
export type EncryptedFlowRequest = { encrypted_flow_data?: unknown; encrypted_aes_key?: unknown; initial_vector?: unknown };

export type DecryptedFlowRequest = { payload: unknown; aesKey: Buffer; iv: Buffer };

const TAG_BYTES = 16;

const base64 = (value: unknown, field: string): Buffer => {
  if (typeof value !== 'string' || !value) throw new FlowDecryptionError(`The Flow request has no ${field}`);
  return Buffer.from(value, 'base64');
};

/** Opens a request. Anything wrong with it (a missing field, another key, a changed body) is a FlowDecryptionError: the endpoint answers 421. */
export function decryptFlowRequest(body: EncryptedFlowRequest, privateKeyPem: string, passphrase?: string): DecryptedFlowRequest {
  const data = base64(body?.encrypted_flow_data, 'encrypted_flow_data');
  const sealedKey = base64(body?.encrypted_aes_key, 'encrypted_aes_key');
  const iv = base64(body?.initial_vector, 'initial_vector');
  if (data.length <= TAG_BYTES) throw new FlowDecryptionError('The Flow request body is too short');
  try {
    const aesKey = privateDecrypt({ key: privateKeyPem, passphrase, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, sealedKey);
    if (aesKey.length !== 16) throw new FlowDecryptionError('The Flow AES key is not 128 bits');
    const decipher = createDecipheriv('aes-128-gcm', aesKey, iv);
    decipher.setAuthTag(data.subarray(data.length - TAG_BYTES));
    const text = Buffer.concat([decipher.update(data.subarray(0, data.length - TAG_BYTES)), decipher.final()]).toString('utf8');
    return { payload: JSON.parse(text) as unknown, aesKey, iv };
  } catch (err) {
    throw err instanceof FlowDecryptionError ? err : new FlowDecryptionError();
  }
}

/** The reply as Meta wants it: base64 of the AES-GCM ciphertext and its tag, using the request's key and its flipped IV. */
export function encryptFlowResponse(response: unknown, aesKey: Buffer, iv: Buffer): string {
  const flipped = Buffer.from(iv.map((byte) => ~byte & 0xff));
  const cipher = createCipheriv('aes-128-gcm', aesKey, flipped);
  return Buffer.concat([cipher.update(JSON.stringify(response), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}
