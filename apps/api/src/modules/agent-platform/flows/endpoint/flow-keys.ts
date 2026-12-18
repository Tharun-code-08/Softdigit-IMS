import { generateKeyPairSync } from 'crypto';

/**
 * The key pair of the Flow endpoint: Meta encrypts each request with the public key, and the endpoint opens it with the private
 * one (flow-crypto.ts). 2048-bit RSA, as Meta requires; the public key is uploaded to Meta for the business number, the private
 * key goes only into the server's settings. Pure, tested in flow-keys.spec.ts against the endpoint's own decryption.
 */
export function generateFlowKeyPair(): { privateKey: string; publicKey: string } {
  const pair = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { privateKey: pair.privateKey, publicKey: pair.publicKey };
}

/** The server setting for a private key, on one line: newlines written as \n (the endpoint reads that form back). */
export function privateKeyEnvLine(privateKey: string): string {
  return `WHATSAPP_FLOW_PRIVATE_KEY="${privateKey.trim().replace(/\r?\n/g, '\\n')}"`;
}

/** Meta's answer when the public key is read back: VALID, or MISMATCH when it does not match the number's signature. */
export type KeyStatus = { present: boolean; signatureStatus: string | null };

export function readKeyStatus(body: unknown): KeyStatus {
  const data = (body as { data?: Array<Record<string, unknown>> } | null)?.data;
  const row = Array.isArray(data) ? data[0] : (body as Record<string, unknown> | null);
  const key = typeof row?.business_public_key === 'string' ? row.business_public_key : '';
  const status = row?.business_public_key_signature_status;
  return { present: key.trim().length > 0, signatureStatus: typeof status === 'string' ? status : null };
}
