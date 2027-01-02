// A pass for Amazon Bedrock that ends within the hour, made from a machine's own role. The same as AWS's token generator:
// a signed address, in base64. No key is stored or copied anywhere.
import { createHash, createHmac } from 'node:crypto';

const HOST = 'bedrock.amazonaws.com';
const sha = (text) => createHash('sha256').update(text).digest('hex');
const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
const encode = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function makePass({ id, secret, session, region, seconds = 3600, now = new Date() }) {
  const at = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const scope = `${at.slice(0, 8)}/${region}/bedrock/aws4_request`;
  const query = Object.entries({
    Action: 'CallWithBearerToken',
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${id}/${scope}`,
    'X-Amz-Date': at,
    'X-Amz-Expires': String(seconds),
    ...(session ? { 'X-Amz-Security-Token': session } : {}),
    'X-Amz-SignedHeaders': 'host',
  })
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .sort()
    .join('&');
  const request = ['POST', '/', query, `host:${HOST}`, '', 'host', sha('')].join('\n');
  const key = [at.slice(0, 8), region, 'bedrock', 'aws4_request'].reduce(hmac, `AWS4${secret}`);
  const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', at, scope, sha(request)].join('\n')).digest('hex');
  return `bedrock-api-key-${Buffer.from(`${HOST}/?${query}&X-Amz-Signature=${signature}&Version=1`).toString('base64')}`;
}
