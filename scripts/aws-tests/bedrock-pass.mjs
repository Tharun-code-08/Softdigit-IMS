// Prints a pass for Amazon Bedrock that ends within the hour, made from the test machine's own role (its credentials are in the
// environment). No key is stored or copied anywhere.
// The pass is checked with one short question first, so a run without access stops here.
import { makePass } from '../practice-server/pass.mjs';

const { AWS_ACCESS_KEY_ID: id, AWS_SECRET_ACCESS_KEY: secret, AWS_SESSION_TOKEN: session, BEDROCK_REGION: region, AI_MODEL: model } = process.env;
const pass = makePass({ id, secret, session, region });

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
