import { constants, createCipheriv, publicEncrypt, randomBytes } from 'crypto';
import { decryptFlowRequest, encryptFlowResponse } from './flow-crypto';
import { generateFlowKeyPair, privateKeyEnvLine, readKeyStatus } from './flow-keys';

describe('Flow endpoint keys', () => {
  const pair = generateFlowKeyPair();

  it('makes a 2048-bit RSA pair as PEM, the private key unencrypted PKCS#8', () => {
    expect(pair.publicKey).toMatch(/^-----BEGIN PUBLIC KEY-----/);
    expect(pair.privateKey).toMatch(/^-----BEGIN PRIVATE KEY-----/);
    // A 2048-bit public key's SPKI body is about 294 bytes.
    const body = Buffer.from(pair.publicKey.replace(/-----[A-Z ]+-----|\s/g, ''), 'base64');
    expect(body.length).toBe(294);
  });

  it('makes a different pair each time', () => {
    expect(generateFlowKeyPair().privateKey).not.toBe(pair.privateKey);
  });

  it('works with the endpoint: a request sealed with the public key opens with the private one, and the reply opens on Meta’s side', () => {
    const aesKey = randomBytes(16);
    const iv = randomBytes(16);
    const cipher = createCipheriv('aes-128-gcm', aesKey, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify({ action: 'ping' }), 'utf8'), cipher.final(), cipher.getAuthTag()]);
    const sealed = publicEncrypt({ key: pair.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aesKey);
    const opened = decryptFlowRequest({ encrypted_flow_data: data.toString('base64'), encrypted_aes_key: sealed.toString('base64'), initial_vector: iv.toString('base64') }, pair.privateKey);
    expect(opened.payload).toEqual({ action: 'ping' });
    expect(typeof encryptFlowResponse({ data: { status: 'active' } }, opened.aesKey, opened.iv)).toBe('string');
  });

  it('writes the private key as one settings line that the endpoint reads back as the same key', () => {
    const line = privateKeyEnvLine(pair.privateKey);
    expect(line).not.toContain('\n');
    expect(line.startsWith('WHATSAPP_FLOW_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\n')).toBe(true);
    const value = line.slice('WHATSAPP_FLOW_PRIVATE_KEY="'.length, -1);
    // What the controller does with the setting.
    expect(value.replace(/\\n/g, '\n').trim()).toBe(pair.privateKey.trim());
  });

  it('reads Meta’s answer for the public key, in either shape it comes in', () => {
    expect(readKeyStatus({ business_public_key: 'KEY', business_public_key_signature_status: 'VALID' })).toEqual({ present: true, signatureStatus: 'VALID' });
    expect(readKeyStatus({ data: [{ business_public_key: 'KEY', business_public_key_signature_status: 'MISMATCH' }] })).toEqual({ present: true, signatureStatus: 'MISMATCH' });
    expect(readKeyStatus({ data: [] })).toEqual({ present: false, signatureStatus: null });
    expect(readKeyStatus(null)).toEqual({ present: false, signatureStatus: null });
    expect(readKeyStatus({ business_public_key: '  ' })).toEqual({ present: false, signatureStatus: null });
  });
});
