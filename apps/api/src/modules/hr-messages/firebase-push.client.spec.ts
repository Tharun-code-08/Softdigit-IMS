import { createVerify, generateKeyPairSync } from 'crypto';
import { FirebaseAway, FirebasePushClient, readFirebaseKey } from './firebase-push.client';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const KEY = JSON.stringify({ type: 'service_account', project_id: 'hr-test', client_email: 'push@hr-test.example', private_key: privateKey, token_uri: 'https://elsewhere.example/token' });
const PUSH = { token: 'phone-token-1', title: 'Your leave was approved', data: { type: 'LEAVE_APPROVED', place: 'LEAVE', id: 'r1' }, tag: 'n1' };

type Answer = { status: number; body?: object } | Error;
/** Firebase and the token address of Google, made up. */
function setup(...answers: Answer[]) {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fetchFn = jest.fn(async (url: string, init: { headers: Record<string, string>; body: string; signal: AbortSignal }) => {
    calls.push({ url, headers: init.headers, body: init.body });
    const answer = url.startsWith('https://oauth2') ? { status: 200, body: { access_token: `access-${calls.length}`, expires_in: 3600 } } : (answers.shift() ?? { status: 200, body: { name: 'm1' } });
    if (answer instanceof Error) throw answer;
    return { ok: answer.status === 200, status: answer.status, json: async () => answer.body ?? {} };
  });
  return { calls, fetchFn, client: new FirebasePushClient(readFirebaseKey(KEY), fetchFn) };
}
const refusal = (status: number, errorCode?: string) => ({ status, body: { error: { code: status, message: 'phone-token-1 is wrong', details: errorCode ? [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode }] : [] } } });

describe('the key of Firebase', () => {
  it('is read as the file is, and as base64', () => {
    for (const text of [KEY, Buffer.from(KEY).toString('base64')]) expect(readFirebaseKey(text)).toMatchObject({ projectId: 'hr-test', email: 'push@hr-test.example' });
  });

  it.each([
    ['no JSON', `{"private_key": "SECRET-PART`], ['a list', '[]'], ['no project', JSON.stringify({ client_email: 'SECRET-PART', private_key: privateKey })],
    ['a project that changes the address', JSON.stringify({ project_id: '../SECRET-PART', client_email: 'x', private_key: privateKey })],
    ['a broken private key', JSON.stringify({ project_id: 'p', client_email: 'x', private_key: '-----BEGIN PRIVATE KEY-----\nSECRET-PART\n-----END PRIVATE KEY-----\n' })],
  ])('that is wrong (%s) is refused without a word of it', (_what, text) => {
    const message = (() => { try { readFirebaseKey(text); return ''; } catch (error) { return String((error as Error).message); } })();
    expect(message).toMatch(/^The key/);
    expect(message).not.toMatch(/SECRET|BEGIN/);
  });
});

describe('sending through Firebase', () => {
  it('asks Google for access with a signed request, once, and sends the phrase and nothing more', async () => {
    const { client, calls } = setup();
    expect(await client.send(PUSH)).toEqual({ ok: true, gone: false });
    expect(await client.send(PUSH)).toEqual({ ok: true, gone: false });
    // Never the address in the key.
    expect(calls.map(({ url }) => url)).toEqual(['https://oauth2.googleapis.com/token', 'https://fcm.googleapis.com/v1/projects/hr-test/messages:send', 'https://fcm.googleapis.com/v1/projects/hr-test/messages:send']);

    const [head, claims, signature] = new URLSearchParams(calls[0].body).get('assertion')!.split('.');
    expect(createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, signature, 'base64url')).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({ iss: 'push@hr-test.example', scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token' });

    expect(calls[1].headers.authorization).toBe('Bearer access-1');
    expect(JSON.parse(calls[1].body)).toEqual({ message: {
      token: 'phone-token-1', notification: { title: 'Your leave was approved', body: 'Open the HR app to see it.' }, data: { type: 'LEAVE_APPROVED', place: 'LEAVE', id: 'r1' },
      android: { priority: 'HIGH', ttl: '86400s', notification: { tag: 'n1' } },
    } });
  });

  it('asks for access again when the old one is about to end', async () => {
    const { client, calls } = setup();
    await client.send(PUSH);
    jest.useFakeTimers({ now: Date.now() + 56 * 60_000, doNotFake: ['setTimeout', 'clearTimeout', 'nextTick'] });
    await client.send(PUSH);
    jest.useRealTimers();
    expect(calls.filter(({ url }) => url.startsWith('https://oauth2'))).toHaveLength(2);
  });

  it('tells a phone that is gone from one message that was refused', async () => {
    const { client } = setup(refusal(404, 'UNREGISTERED'), refusal(400, 'INVALID_ARGUMENT'), refusal(403, 'SENDER_ID_MISMATCH'));
    expect([await client.send(PUSH), await client.send(PUSH), await client.send(PUSH)]).toEqual([
      { ok: false, gone: true, error: 'UNREGISTERED' }, { ok: false, gone: false, error: 'INVALID_ARGUMENT' }, { ok: false, gone: false, error: 'SENDER_ID_MISMATCH' },
    ]);
  });

  it.each<[string, Answer]>([
    ['the key was withdrawn', refusal(401)], ['no right to send', refusal(403)], ['no such project', refusal(404)], ['too many', refusal(429, 'QUOTA_EXCEEDED')], ['down', refusal(503, 'UNAVAILABLE')], ['no network', new Error('phone-token-1 fetch failed')],
  ])('throws when nothing can be sent (%s), without the address of the phone', async (_what, answer) => {
    const error = await setup(answer).client.send(PUSH).then(() => null, (thrown: Error) => thrown);
    expect(error).toBeInstanceOf(FirebaseAway);
    expect(error!.message).not.toContain('phone-token-1');
  });

  it('asks for access again after it was refused, and gives up on no answer', async () => {
    const { client, calls } = setup(refusal(401));
    await expect(client.send(PUSH)).rejects.toThrow(FirebaseAway);
    expect(await client.send(PUSH)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(4);

    const silent = jest.fn((_: string, { signal }: { signal: AbortSignal }) => new Promise<never>((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); }));
    await expect(new FirebasePushClient(readFirebaseKey(KEY), silent, 20).send(PUSH)).rejects.toThrow(FirebaseAway);
  });
});
