// The one way out of the practice server: questions to two AI models in our own AWS account, and nothing else. The API itself
// reaches only this machine. Each question gets a pass made from the machine's role, so no key is kept here.
import { createServer } from 'node:http';
import { createServer as createHttp2Server } from 'node:http2';
import { fileURLToPath } from 'node:url';
import { makePass } from './pass.mjs';

const REGION = 'ap-south-1';
const MODELS = `https://bedrock-runtime.${REGION}.amazonaws.com`;
const MACHINE = 'http://169.254.169.254/latest';
export const CHAT_MODEL = 'deepseek.v3.2';
export const PHOTO_MODEL = 'in.moonshotai.kimi-k3.1';
/** Four photos of 12 MB, as text. */
const MOST_BYTES = 70 * 1024 * 1024;
const MOST_WORDS = 16_000;

/** Why a question is not let through, or null. */
export function refusal(method, path, body) {
  if (method !== 'POST') return 'Only questions go through here.';
  if (path === '/openai/v1/chat/completions') {
    if (body?.model !== CHAT_MODEL) return 'This model is not open here.';
    return body.max_tokens > 0 && body.max_tokens <= MOST_WORDS ? null : 'A question needs a limit for its answer.';
  }
  if (decodeURIComponent(path) === `/model/${PHOTO_MODEL}/converse`) {
    const most = body?.inferenceConfig?.maxTokens;
    return most > 0 && most <= MOST_WORDS ? null : 'A question needs a limit for its answer.';
  }
  return 'This address is not open here.';
}

let role = null;
async function roleNow() {
  if (role && role.until - Date.now() > 10 * 60_000) return role;
  const token = await (await fetch(`${MACHINE}/api/token`, { method: 'PUT', headers: { 'X-aws-ec2-metadata-token-ttl-seconds': '300' } })).text();
  const read = async (path) => (await fetch(`${MACHINE}/meta-data/iam/security-credentials/${path}`, { headers: { 'X-aws-ec2-metadata-token': token } })).text();
  const now = JSON.parse(await read((await read('')).trim()));
  role = { id: now.AccessKeyId, secret: now.SecretAccessKey, session: now.Token, until: Date.parse(now.Expiration) };
  return role;
}
const passNow = async () => {
  const { id, secret, session } = await roleNow();
  return makePass({ id, secret, session, region: REGION, seconds: 600 });
};

async function whole(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > MOST_BYTES) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

const say = (response, status, message) => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ message, error: { message } }));
};

export const answer = ({ ask = fetch, pass = passNow } = {}) => async (request, response) => {
  const gone = new AbortController();
  response.on('close', () => gone.abort());
  try {
    const sent = await whole(request);
    if (!sent) return say(response, 413, 'Too large.');
    let body = null;
    try {
      body = JSON.parse(sent.toString('utf8'));
    } catch {
      // Refused below.
    }
    const path = request.url.split('?')[0];
    const why = refusal(request.method, path, body);
    if (why) return say(response, 403, why);
    const reply = await ask(`${MODELS}${path}`, { method: 'POST', body: sent, signal: gone.signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${await pass()}` } });
    const headers = {};
    for (const name of ['content-type', 'x-amzn-requestid', 'x-amzn-errortype', 'retry-after']) if (reply.headers.get(name)) headers[name] = reply.headers.get(name);
    response.writeHead(reply.status, headers);
    for await (const part of reply.body ?? []) response.write(part);
    response.end();
    console.log(new Date().toISOString(), path, reply.status);
  } catch (error) {
    if (gone.signal.aborted) return;
    console.error(new Date().toISOString(), 'failed', error.message);
    // Cut off in the middle, an answer must not look whole.
    if (response.headersSent) (response.stream ?? response).destroy();
    else say(response, 502, 'The model could not be reached.');
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Chat comes over HTTP/1.1, and the AWS client for photos speaks HTTP/2.
  createServer(answer()).listen(3901, '127.0.0.1');
  createHttp2Server(answer()).listen(3902, '127.0.0.1');
  console.log('open');
}
