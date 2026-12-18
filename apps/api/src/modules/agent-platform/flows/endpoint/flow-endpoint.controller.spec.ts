import { constants, createCipheriv, createDecipheriv, createHmac, generateKeyPairSync, publicEncrypt, randomBytes } from 'crypto';
import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { FlowEndpointController } from './flow-endpoint.controller';
import { FLOW_UNAVAILABLE_MESSAGE, FlowEndpointService } from './flow-endpoint.service';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const SECRET = 'app-secret';

/** A request as Meta sends it: encrypted, and signed over the raw body. */
function metaCall(payload: unknown, opts: { secret?: string; publicKey?: string } = {}) {
  const aesKey = randomBytes(16);
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-128-gcm', aesKey, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  const sealed = publicEncrypt({ key: opts.publicKey ?? keys.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aesKey);
  const raw = Buffer.from(JSON.stringify({ encrypted_flow_data: data.toString('base64'), encrypted_aes_key: sealed.toString('base64'), initial_vector: iv.toString('base64') }));
  const signature = `sha256=${createHmac('sha256', opts.secret ?? SECRET).update(raw).digest('hex')}`;
  return { req: { rawBody: raw, body: JSON.parse(raw.toString()) } as never, signature, aesKey, iv };
}

/** Meta reading the reply: the same key, the flipped IV. */
function readReply(reply: string, aesKey: Buffer, iv: Buffer): unknown {
  const raw = Buffer.from(reply, 'base64');
  const decipher = createDecipheriv('aes-128-gcm', aesKey, Buffer.from(iv.map((b) => ~b & 0xff)));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]).toString('utf8'));
}

const build = (settings: Record<string, string | undefined> = { WHATSAPP_FLOW_PRIVATE_KEY: keys.privateKey, WHATSAPP_APP_SECRET: SECRET }) => {
  const endpoint = new FlowEndpointService();
  const controller = new FlowEndpointController({ get: (k: string) => settings[k] } as never, endpoint);
  return { controller, endpoint };
};

describe('FlowEndpointController', () => {
  it('answers a signed, encrypted health check with an encrypted reply', async () => {
    const { controller } = build();
    const call = metaCall({ version: '3.0', action: 'ping' });
    const reply = await controller.handle(call.req, call.signature);
    expect(readReply(reply, call.aesKey, call.iv)).toEqual({ data: { status: 'active' } });
  });

  it('accepts the key with its newlines written as \\n, as an environment variable keeps it', async () => {
    const { controller } = build({ WHATSAPP_FLOW_PRIVATE_KEY: keys.privateKey.replace(/\n/g, '\\n'), WHATSAPP_APP_SECRET: SECRET });
    const call = metaCall({ action: 'ping' });
    expect(readReply(await controller.handle(call.req, call.signature), call.aesKey, call.iv)).toEqual({ data: { status: 'active' } });
  });

  it('refuses a request signed with another secret, or not signed, before decrypting anything', async () => {
    const { controller, endpoint } = build();
    const spy = jest.spyOn(endpoint, 'handle');
    const wrong = metaCall({ action: 'ping' }, { secret: 'someone-else' });
    await expect(controller.handle(wrong.req, wrong.signature)).rejects.toMatchObject({ status: 432 });
    await expect(controller.handle(wrong.req, undefined)).rejects.toMatchObject({ status: 432 });
    await expect(controller.handle({ body: {} } as never, 'sha256=00')).rejects.toBeInstanceOf(HttpException);
    expect(spy).not.toHaveBeenCalled();
  });

  it('answers 421 to a request it cannot decrypt, so Meta fetches the key again', async () => {
    const { controller } = build();
    const other = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const call = metaCall({ action: 'ping' }, { publicKey: other.publicKey });
    await expect(controller.handle(call.req, call.signature)).rejects.toMatchObject({ status: 421 });
  });

  it('is off (503) until the private key is set', async () => {
    const { controller } = build({ WHATSAPP_APP_SECRET: SECRET });
    const call = metaCall({ action: 'ping' });
    await expect(controller.handle(call.req, call.signature)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('never tells the phone why a form failed: it shows the same message, encrypted', async () => {
    const { controller, endpoint } = build();
    jest.spyOn(endpoint, 'handle').mockRejectedValueOnce(new Error('relation "secret_table" does not exist'));
    const call = metaCall({ action: 'INIT', flow_token: 't' });
    const reply = await controller.handle(call.req, call.signature);
    expect(readReply(reply, call.aesKey, call.iv)).toEqual({ data: { error_message: FLOW_UNAVAILABLE_MESSAGE } });
    expect(reply).not.toContain('secret_table');
  });
});
