import { constants, createCipheriv, generateKeyPairSync, publicEncrypt, randomBytes, createDecipheriv } from 'crypto';
import { decryptFlowRequest, encryptFlowResponse, FlowDecryptionError } from './flow-crypto';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

/** What Meta does to build a request: a fresh AES key sealed with the public key, the body sealed with that key. */
function metaRequest(payload: unknown, publicKey = keys.publicKey) {
  const aesKey = randomBytes(16);
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-128-gcm', aesKey, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  const sealed = publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aesKey);
  return { aesKey, iv, body: { encrypted_flow_data: data.toString('base64'), encrypted_aes_key: sealed.toString('base64'), initial_vector: iv.toString('base64') } };
}

describe('Flow endpoint encryption', () => {
  it('opens a request the way Meta builds it', () => {
    const sent = metaRequest({ version: '3.0', action: 'ping' });
    const opened = decryptFlowRequest(sent.body, keys.privateKey);
    expect(opened.payload).toEqual({ version: '3.0', action: 'ping' });
    expect(opened.aesKey.equals(sent.aesKey)).toBe(true);
    expect(opened.iv.equals(sent.iv)).toBe(true);
  });

  it('seals the reply with the same key and the flipped IV, as Meta opens it', () => {
    const sent = metaRequest({ action: 'ping' });
    const opened = decryptFlowRequest(sent.body, keys.privateKey);
    const reply = encryptFlowResponse({ data: { status: 'active' } }, opened.aesKey, opened.iv);
    // Meta's side: flip the IV, split off the 16-byte tag.
    const raw = Buffer.from(reply, 'base64');
    const decipher = createDecipheriv('aes-128-gcm', sent.aesKey, Buffer.from(sent.iv.map((b) => ~b & 0xff)));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    const text = Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]).toString('utf8');
    expect(JSON.parse(text)).toEqual({ data: { status: 'active' } });
  });

  it('refuses a request sealed for another key', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    expect(() => decryptFlowRequest(metaRequest({ a: 1 }, other.publicKey).body, keys.privateKey)).toThrow(FlowDecryptionError);
  });

  it('refuses a body that was changed on the way (the tag no longer matches)', () => {
    const sent = metaRequest({ action: 'data_exchange' });
    const bytes = Buffer.from(sent.body.encrypted_flow_data, 'base64');
    bytes[0] = bytes[0]! ^ 0xff;
    expect(() => decryptFlowRequest({ ...sent.body, encrypted_flow_data: bytes.toString('base64') }, keys.privateKey)).toThrow(FlowDecryptionError);
  });

  it('refuses a request with missing, empty or too-short parts', () => {
    const sent = metaRequest({ a: 1 });
    expect(() => decryptFlowRequest({ ...sent.body, initial_vector: undefined }, keys.privateKey)).toThrow(FlowDecryptionError);
    expect(() => decryptFlowRequest({ ...sent.body, encrypted_aes_key: '' }, keys.privateKey)).toThrow(FlowDecryptionError);
    expect(() => decryptFlowRequest({ ...sent.body, encrypted_flow_data: Buffer.alloc(8).toString('base64') }, keys.privateKey)).toThrow(FlowDecryptionError);
    expect(() => decryptFlowRequest(undefined as never, keys.privateKey)).toThrow(FlowDecryptionError);
  });

  it('refuses when the private key is not a key at all', () => {
    expect(() => decryptFlowRequest(metaRequest({ a: 1 }).body, 'not a key')).toThrow(FlowDecryptionError);
  });
});
