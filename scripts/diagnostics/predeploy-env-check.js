#!/usr/bin/env node
/**
 * Read-only check of apps/api/.env against what the code being deployed requires at startup
 * (apps/api/src/config/env.validation.ts). Prints only "ok" or the problem for each rule, never a secret
 * (the public web address that emails link to is shown, so a wrong site is seen before the deploy).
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
const warn = (msg) => console.log(`warning  ${msg}`);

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

// Same rule as webLinkProblem(): the address every link in an email starts with.
const withoutSlash = (v) => (v || '').trim().replace(/\/+$/, '') || null;
const linkBase =
  withoutSlash(env.PUBLIC_WEB_URL) || withoutSlash(env.WEB_APP_URL) || withoutSlash(env.APP_URL) || withoutSlash((env.WEB_ORIGIN || '').split(',')[0]);
let linkUrl = null;
if (!linkBase) bad('no web address is set for the links in emails: set PUBLIC_WEB_URL to the https address of the web app (production refuses to start)');
else {
  try {
    linkUrl = new URL(linkBase);
  } catch {
    bad(`the web address for email links (${linkBase}) is not a valid address (production refuses to start)`);
  }
}
if (linkUrl) {
  if (['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(linkUrl.hostname)) bad(`links in emails would point at ${linkUrl.hostname} (production refuses to start): set PUBLIC_WEB_URL`);
  else if (linkUrl.protocol !== 'https:') bad(`links in emails would use plain http (${linkBase}): set PUBLIC_WEB_URL to the https address (production refuses to start)`);
  else ok(`links in emails go to ${linkUrl.origin}`);
}

// Same rules as mailTransportProblem() and mailFromProblem(): mail must really go out, from a real address.
const mailTransport = (env.MAIL_TRANSPORT || '').trim().toLowerCase();
if (mailTransport === 'json') bad('MAIL_TRANSPORT=json only captures mail and sends nothing (production refuses to start): use ses or an SMTP_HOST');
else if (mailTransport !== 'ses' && !(env.SMTP_HOST || '').trim()) bad('no mail provider is set (production refuses to start): use MAIL_TRANSPORT=ses or an SMTP_HOST');
else ok(`mail goes out through ${mailTransport === 'ses' ? 'the Amazon SES API' : 'SMTP'}`);
const smtpUser = (env.SMTP_USER || '').trim();
const looksLikeAddress = (v) => /^[^s@]+@[^s@]+.[^s@]+$/.test(v);
if (mailTransport === 'ses' && !(env.MAIL_FROM || '').trim()) bad('MAIL_FROM is required with MAIL_TRANSPORT=ses (production refuses to start)');
else if ((env.SMTP_HOST || '').trim() && smtpUser && !looksLikeAddress(smtpUser) && !(env.MAIL_FROM || '').trim()) bad('MAIL_FROM is required when SMTP_USER is not an email address (production refuses to start)');
else ok('mail has a real sender address');

// RFQ supplier links are signed with this; without it sending an RFQ fails with a server error.
if (!(env.SUPPLIER_PORTAL_SECRET || '').trim()) bad('SUPPLIER_PORTAL_SECRET is not set: sending an RFQ would fail (supplier links cannot be signed)');
else ok('SUPPLIER_PORTAL_SECRET is set');

// Not startup rules, but worth knowing.
// A valid https address can still be the wrong site (an old staging domain once was): compare it with the app's own address.
const site = (host) => host.split('.').slice(-2).join('.');
const appBase = withoutSlash(env.APP_BASE_URL);
if (linkUrl && appBase) {
  try {
    const appHost = new URL(appBase).hostname;
    if (site(linkUrl.hostname) !== site(appHost)) info(`emails link to ${linkUrl.hostname} but APP_BASE_URL is ${appHost}: check that the links go to the right site`);
  } catch {
    /* APP_BASE_URL is not an address; the Google sign-in check reports that */
  }
}
// Mail tracking and copies (warnings: the app starts without them, but mail behaves differently).
if (mailTransport === 'ses') {
  const hasSet = Boolean((env.SES_CONFIGURATION_SET || '').trim());
  const hasTopic = Boolean((env.SES_EVENTS_TOPIC_ARN || '').trim());
  if (hasSet !== hasTopic) warn(`${hasSet ? 'SES_CONFIGURATION_SET' : 'SES_EVENTS_TOPIC_ARN'} is set without ${hasSet ? 'SES_EVENTS_TOPIC_ARN' : 'SES_CONFIGURATION_SET'}: delivery tracking needs both (bounces and spam complaints would be missed)`);
  else if (!hasSet) warn('delivery tracking is off (SES_CONFIGURATION_SET and SES_EVENTS_TOPIC_ARN unset): bounces, spam complaints and delivery status are not recorded');
  else ok('delivery tracking is configured (SES_CONFIGURATION_SET and SES_EVENTS_TOPIC_ARN)');
  if (hasSet && !(env.SES_BUSINESS_CONFIGURATION_SET || '').trim()) {
    warn("SES_BUSINESS_CONFIGURATION_SET is not set: workspaces' mail still uses SES_CONFIGURATION_SET, so one workspace's bounced customer can block that address for every workspace (create the set with the suppression override first)");
  }
}
if ((env.MAIL_BCC || '').trim()) warn(`MAIL_BCC is set: a copy of ordinary platform mail goes to ${env.MAIL_BCC.trim()} (never codes or reset links, never a workspace's mail)`);
if (!(env.EMAIL_PREFERENCES_SECRET || '').trim()) warn('EMAIL_PREFERENCES_SECRET is not set: unsubscribe links are signed with JWT_SECRET (it works; rotating JWT_SECRET would break links already sent)');
// Campaigns from the Control Center (mail plan 3.1): off unless MARKETING_SEND_ENABLED is exactly "true", and then they need their own sender, configuration set and postal address.
if ((env.MARKETING_SEND_ENABLED || '').trim().toLowerCase() === 'true') {
  const missing = ['MARKETING_FROM', 'MARKETING_SES_CONFIGURATION_SET', 'MARKETING_POSTAL_ADDRESS'].filter((key) => !(env[key] || '').trim());
  if (missing.length) bad(`MARKETING_SEND_ENABLED is true but ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set: campaigns would be refused (they never fall back to the transactional sender)`);
  else ok('campaign email is configured (MARKETING_FROM, MARKETING_SES_CONFIGURATION_SET, MARKETING_POSTAL_ADDRESS) and switched on');
} else if ((env.MARKETING_FROM || '').trim() || (env.MARKETING_SES_CONFIGURATION_SET || '').trim()) {
  info('campaign email is set up but switched off (MARKETING_SEND_ENABLED is not "true"): test sends work, real sends are refused');
}
// Own-domain sending (mail plan 3.2): per-domain identities in the platform's SES account, so the server's role must be allowed to manage them.
if ((env.OWN_DOMAIN_SENDING_ENABLED || '').trim().toLowerCase() === 'true') {
  if (!(env.SES_BUSINESS_CONFIGURATION_SET || '').trim()) bad("OWN_DOMAIN_SENDING_ENABLED is true but SES_BUSINESS_CONFIGURATION_SET is not set: a workspace's bounces would land on the account-wide suppression list");
  else info('own-domain sending is on: the server role needs, on identity/*, ses:CreateEmailIdentity, ses:TagResource, ses:GetEmailIdentity, ses:DeleteEmailIdentity and ses:PutEmailIdentityMailFromAttributes, and on the configuration set ses:GetConfigurationSet and ses:PutEmailIdentityConfigurationSetAttributes (the AWS docs do not say which of the last two creating with a configuration set needs, so grant both; the first connect proves it)');
}
if (env.SECRET_VAULT_KEYS && env.SECRET_VAULT_ACTIVE_KEY) ok('SECRET_VAULT_KEYS and SECRET_VAULT_ACTIVE_KEY are set (GST portal credentials, webhooks, bank and ID numbers of staff)');
else info('SECRET_VAULT_KEYS / SECRET_VAULT_ACTIVE_KEY not both set: GST portal credentials and webhooks will be unavailable, and bank and ID numbers of staff cannot be saved');
info(`REDIS_DB is ${env.REDIS_DB === undefined ? 'unset (0)' : JSON.stringify(env.REDIS_DB)}; staging and production on one Redis need different values`);
info(`MIGRATION_DATABASE_URL is ${env.MIGRATION_DATABASE_URL ? 'set (migrations run as that role)' : 'not set (migrations run as DATABASE_URL, as before)'}`);

console.log(problems ? `\n${problems} problem(s): fix them in ${file} before deploying.` : '\nNo problems: the .env meets the startup rules of the code being deployed.');
process.exit(problems ? 1 : 0);
