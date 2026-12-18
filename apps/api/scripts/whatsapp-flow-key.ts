/**
 * The key of the WhatsApp Flow endpoint: make it, put its public half at Meta, and check Meta has it.
 *
 *   npm run whatsapp:flow-key --workspace=api -- generate --out <folder>   make a key pair in a folder OUTSIDE this repository
 *   npm run whatsapp:flow-key --workspace=api -- upload --public <file>    give Meta the public key for the platform number
 *   npm run whatsapp:flow-key --workspace=api -- status                    ask Meta what it holds (VALID is what you want)
 *
 * `generate` writes private.pem, public.pem and private-key-setting.txt (the one line for the server's settings) and prints no
 * secret. The private key goes only into the server's WHATSAPP_FLOW_PRIVATE_KEY; the public key is not secret. `upload` and
 * `status` need WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN (and optionally WHATSAPP_API_URL) in apps/api/.env or the
 * environment, as `whatsapp:flows` does. Meta signs the key on upload; upload it again if the number is registered again.
 */
import { config as loadEnv } from 'dotenv';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join, relative, resolve, sep } from 'path';
import { generateFlowKeyPair, privateKeyEnvLine, readKeyStatus } from '../src/modules/agent-platform/flows/endpoint/flow-keys';

const REPO_ROOT = resolve(__dirname, '..', '..', '..');

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function generate(): void {
  const out = flag('--out');
  if (!out) throw new Error('Say where to put the key: generate --out <folder>');
  const dir = resolve(out);
  // A private key must never end up in a commit.
  const inside = relative(REPO_ROOT, dir);
  if (inside === '' || (!inside.startsWith('..') && !inside.startsWith(sep))) throw new Error(`Choose a folder outside the repository (${REPO_ROOT}); a private key must not be committed.`);
  mkdirSync(dir, { recursive: true });
  const files = ['private.pem', 'public.pem', 'private-key-setting.txt'].map((f) => join(dir, f));
  const existing = files.find((f) => existsSync(f));
  if (existing) throw new Error(`${existing} already exists. Choose another folder rather than replace a key that may be in use.`);
  const { privateKey, publicKey } = generateFlowKeyPair();
  writeFileSync(files[0]!, privateKey, { mode: 0o600 });
  writeFileSync(files[1]!, publicKey);
  writeFileSync(files[2]!, `${privateKeyEnvLine(privateKey)}\n`, { mode: 0o600 });
  console.log(`Made a 2048-bit RSA key pair in ${dir}:`);
  console.log('  private.pem              the private key. Keep it secret; it goes only into the server.');
  console.log('  private-key-setting.txt  the line to put in the server settings (WHATSAPP_FLOW_PRIVATE_KEY).');
  console.log('  public.pem               the public key, for Meta: npm run whatsapp:flow-key -- upload --public <that file>');
}

function meta(): { base: string; token: string; numberId: string } {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const numberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token || !numberId) throw new Error('Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID first.');
  return { base: (process.env.WHATSAPP_API_URL?.trim() || 'https://graph.facebook.com/v20.0').replace(/\/+$/, ''), token, numberId };
}

async function upload(): Promise<void> {
  const file = flag('--public');
  if (!file) throw new Error('Say which public key to upload: upload --public <public.pem>');
  const publicKey = readFileSync(resolve(file), 'utf8');
  if (!publicKey.includes('BEGIN PUBLIC KEY')) throw new Error('That file is not a public key (it should start with -----BEGIN PUBLIC KEY-----). Never upload the private key.');
  const { base, token, numberId } = meta();
  const res = await fetch(`${base}/${encodeURIComponent(numberId)}/whatsapp_business_encryption`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ business_public_key: publicKey }),
  });
  const body = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } };
  if (!res.ok || body.success !== true) throw new Error(`Meta refused the key (${res.status}): ${body.error?.message ?? 'no reason given'}`);
  console.log('Meta took the public key. Check it with: npm run whatsapp:flow-key -- status');
}

async function status(): Promise<void> {
  const { base, token, numberId } = meta();
  const res = await fetch(`${base}/${encodeURIComponent(numberId)}/whatsapp_business_encryption`, { headers: { authorization: `Bearer ${token}` } });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) throw new Error(`Meta refused the request (${res.status}): ${body.error?.message ?? 'no reason given'}`);
  const key = readKeyStatus(body);
  if (!key.present) console.log('Meta holds no public key for this number yet. Upload one.');
  else console.log(`Meta holds a public key for this number. Signature: ${key.signatureStatus ?? 'unknown'}${key.signatureStatus === 'VALID' ? '' : ' (VALID is what you want; upload the key again if it says MISMATCH)'}`);
}

async function main(): Promise<void> {
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  const command = process.argv[2];
  if (command === 'generate') return generate();
  if (command === 'upload') return upload();
  if (command === 'status') return status();
  throw new Error('Use one of: generate --out <folder> | upload --public <file> | status');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
