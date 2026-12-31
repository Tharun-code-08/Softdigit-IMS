// Prints a pass for Amazon Bedrock that ends within the hour, made from the test machine's own role (its credentials are in the
// environment). No key is stored or copied anywhere. The same as AWS's token generator: a signed address, in base64.
// The pass is checked with one short question first, so a run without access stops here.
import { createHash, createHmac } from 'node:crypto';

const { AWS_ACCESS_KEY_ID: id, AWS_SECRET_ACCESS_KEY: secret, AWS_SESSION_TOKEN: session, BEDROCK_REGION: region, AI_MODEL: model } = process.env;
const HOST = 'bedrock.amazonaws.com';
const SECONDS = 3600;
const sha = (text) => createHash('sha256').update(text).digest('hex');
const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
const encode = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const at = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
const scope = `${at.slice(0, 8)}/${region}/bedrock/aws4_request`;
const query = Object.entries({
  Action: 'CallWithBearerToken',
  'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
  'X-Amz-Credential': `${id}/${scope}`,
  'X-Amz-Date': at,
  'X-Amz-Expires': String(SECONDS),
  ...(session ? { 'X-Amz-Security-Token': session } : {}),
  'X-Amz-SignedHeaders': 'host',
})
  .map(([name, value]) => `${encode(name)}=${encode(value)}`)
  .sort()
  .join('&');
const request = ['POST', '/', query, `host:${HOST}`, '', 'host', sha('')].join('\n');
const key = ['aws4_request'].reduce(hmac, [at.slice(0, 8), region, 'bedrock'].reduce(hmac, `AWS4${secret}`));
const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', at, scope, sha(request)].join('\n')).digest('hex');
const pass = `bedrock-api-key-${Buffer.from(`${HOST}/?${query}&X-Amz-Signature=${signature}&Version=1`).toString('base64')}`;

const answer = await fetch(`https://bedrock-runtime.${region}.amazonaws.com/openai/v1/chat/completions`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${pass}` },
  body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: 'user', content: 'Say ok' }] }),
});
if (!answer.ok) {
  console.error(`The model refused the pass: ${answer.status} ${(await answer.text()).slice(0, 400)}`);
  process.exit(1);
}
console.log(pass);
