#!/usr/bin/env node
/**
 * Read-only check of apps/api/.env against what the code being deployed requires at startup
 * (apps/api/src/config/env.validation.ts). Prints only "ok" or the problem for each rule, never a value.
 *
 * Usage (on the server, from the checkout):  node scripts/diagnostics/predeploy-env-check.js [path/to/.env]
 * Runs with plain Node: no dependencies, so it works before `npm ci`.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const file = process.argv[2] || path.join(__dirname, '..', '..', 'apps', 'api', '.env');
let text;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (err) {
  console.log(`PROBLEM  cannot read ${file}: ${err.message}`);
  process.exit(1);
}
const env = {};
for (const raw of text.split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = m[2].trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  env[m[1]] = v;
}
// PM2 or the shell may set some of these instead: the process environment wins, as at startup.
for (const k of Object.keys(process.env)) if (env[k] === undefined && /^(NODE_ENV|BACKUP_|OTP_|SECRET_VAULT_|JWT_|REFRESH_|COOKIE_)/.test(k)) env[k] = process.env[k];

let problems = 0;
const ok = (msg) => console.log(`ok       ${msg}`);
const bad = (msg) => {
  problems += 1;
  console.log(`PROBLEM  ${msg}`);
};
const info = (msg) => console.log(`info     ${msg}`);

const prod = env.NODE_ENV === 'production';
(prod ? ok : bad)(`NODE_ENV is ${prod ? 'production' : 'not production (the startup rules below apply only in production)'}`);

// Same rule as secretProblem(): no published placeholder, and access and refresh secrets differ.
const PUBLISHED_SECRET = /replace_me|change_?me|ci_(?:jwt|refresh|cookie)_secret|your[-_]?secret|^(.)\1+$/i;
for (const name of ['JWT_SECRET', 'REFRESH_SECRET', 'COOKIE_SECRET']) {
  const v = (env[name] || '').trim();
  if (!v) bad(`${name} is not set`);
  else if (PUBLISHED_SECRET.test(v)) bad(`${name} is a placeholder from the example or CI configuration (production refuses to start)`);
  else ok(`${name} is set and not a placeholder`);
}
if ((env.JWT_SECRET || '').trim() && (env.JWT_SECRET || '').trim() === (env.REFRESH_SECRET || '').trim()) bad('JWT_SECRET and REFRESH_SECRET are the same value (production refuses to start)');
else ok('JWT_SECRET and REFRESH_SECRET differ');

// Same rule as backupKeyProblem().
if (String(env.BACKUP_FEATURE_ENABLED).toLowerCase() === 'false') {
  ok('BACKUP_FEATURE_ENABLED=false, so no backup key ring is needed');
} else {
  const raw = env.BACKUP_ENCRYPTION_KEYS || '';
  const active = env.BACKUP_ENCRYPTION_ACTIVE_KEY || '';
  if (!raw || !active) bad('BACKUP_ENCRYPTION_KEYS and BACKUP_ENCRYPTION_ACTIVE_KEY are both needed (or BACKUP_FEATURE_ENABLED=false)');
  else {
    let keys = null;
    try {
      keys = JSON.parse(raw);
    } catch {
      bad('BACKUP_ENCRYPTION_KEYS is not a JSON object of key id to base64 key');
    }
    if (keys) {
      const key = keys && typeof keys === 'object' ? keys[active] : undefined;
      if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(key)) bad('BACKUP_ENCRYPTION_ACTIVE_KEY does not name a 256-bit base64 key in BACKUP_ENCRYPTION_KEYS');
      else ok('backup key ring is valid and its active key is a 256-bit key');
    }
  }
}

// Same rule as otpProviderProblem().
if (env.OTP_PROVIDER && env.OTP_PROVIDER.trim().toLowerCase() === 'dummy') bad('OTP_PROVIDER=dummy is refused in production');
else ok('OTP_PROVIDER is not the dummy provider');

// Not startup rules, but worth knowing.
if (env.SECRET_VAULT_KEYS && env.SECRET_VAULT_ACTIVE_KEY) ok('SECRET_VAULT_KEYS and SECRET_VAULT_ACTIVE_KEY are set (GST portal credentials, webhooks)');
else info('SECRET_VAULT_KEYS / SECRET_VAULT_ACTIVE_KEY not both set: GST portal credentials and webhooks will be unavailable');
info(`REDIS_DB is ${env.REDIS_DB === undefined ? 'unset (0)' : JSON.stringify(env.REDIS_DB)}; staging and production on one Redis need different values`);
info(`MIGRATION_DATABASE_URL is ${env.MIGRATION_DATABASE_URL ? 'set (migrations run as that role)' : 'not set (migrations run as DATABASE_URL, as before)'}`);

console.log(problems ? `\n${problems} problem(s): fix them in ${file} before deploying.` : '\nNo problems: the .env meets the startup rules of the code being deployed.');
process.exit(problems ? 1 : 0);
