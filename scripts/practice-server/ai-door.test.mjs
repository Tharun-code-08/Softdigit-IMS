import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { connect, createServer as createHttp2Server } from 'node:http2';
import { test } from 'node:test';
import { answer, CHAT_MODEL, PHOTO_MODEL, refusal } from './ai-door.mjs';

const CHAT = '/openai/v1/chat/completions';
const PHOTO = `/model/${PHOTO_MODEL}/converse`;
const chat = { model: CHAT_MODEL, max_tokens: 100, messages: [] };
const photo = { inferenceConfig: { maxTokens: 100 }, messages: [] };

test('only the two models go through, each with a limit for its answer', () => {
  assert.equal(refusal('POST', CHAT, chat), null);
  assert.equal(refusal('POST', PHOTO, photo), null);
  for (const [method, path, body] of [
    ['GET', CHAT, chat],
    ['POST', CHAT, { ...chat, model: 'another' }],
    ['POST', CHAT, { ...chat, max_tokens: undefined }],
    ['POST', CHAT, { ...chat, max_tokens: 1_000_000 }],
    ['POST', CHAT, null],
    ['POST', PHOTO, {}],
    ['POST', '/model/another/converse', photo],
    ['POST', `/model/${PHOTO_MODEL}/../another/converse`, photo],
    ['POST', '/', chat],
  ]) assert.equal(typeof refusal(method, path, body), 'string', `${method} ${path} ${JSON.stringify(body)}`);
});

/** A door in front of a made-up model. */
async function door(make, ask) {
  const asked = [];
  const server = make(answer({ pass: async () => 'a-pass', ask: async (url, init) => (asked.push([url, init.headers.authorization, init.body.toString()]), ask()) }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { asked, server, at: `http://127.0.0.1:${server.address().port}` };
}

test('a question goes on with a pass of its own, and never with what the caller sent', async () => {
  const { asked, server, at } = await door(createServer, () => new Response('data: 1\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } }));
  const reply = await fetch(at + CHAT, { method: 'POST', headers: { authorization: 'Bearer local' }, body: JSON.stringify(chat) });
  assert.equal(reply.headers.get('content-type'), 'text/event-stream');
  assert.equal(await reply.text(), 'data: 1\n\n');
  const refused = await fetch(`${at}/elsewhere`, { method: 'POST', body: '{}' });
  assert.equal(refused.status, 403);
  await refused.text();
  assert.deepEqual(asked, [[`https://bedrock-runtime.ap-south-1.amazonaws.com${CHAT}`, 'Bearer a-pass', JSON.stringify(chat)]]);
  server.closeAllConnections();
  server.close();
});

test('the same over HTTP/2, with the refusal of the model as it is', async () => {
  const { asked, server, at } = await door(createHttp2Server, () => new Response('{"message":"slow down"}', { status: 429, headers: { 'x-amzn-errortype': 'ThrottlingException' } }));
  const client = connect(at);
  const stream = client.request({ ':method': 'POST', ':path': PHOTO });
  stream.end(JSON.stringify(photo));
  const [headers, text] = await Promise.all([
    new Promise((done) => stream.on('response', done)),
    (async () => {
      let all = '';
      for await (const part of stream) all += part;
      return all;
    })(),
  ]);
  assert.deepEqual([headers[':status'], headers['x-amzn-errortype'], text], [429, 'ThrottlingException', '{"message":"slow down"}']);
  assert.equal(asked.length, 1);
  client.close();
  server.close();
});

test('a model that cannot be reached is said so', async () => {
  const { server, at } = await door(createServer, () => Promise.reject(new Error('no way')));
  const reply = await fetch(at + CHAT, { method: 'POST', body: JSON.stringify(chat) });
  assert.equal(reply.status, 502);
  await reply.text();
  server.closeAllConnections();
  server.close();
});
