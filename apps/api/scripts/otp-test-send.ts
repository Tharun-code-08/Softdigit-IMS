/**
 * Sends one real text-message code through AWS End User Messaging SMS with the configured DLT
 * entity, sender ID and the chosen purpose's template (mobile roadmap A7). Run it once the DLT
 * registration is approved, before switching number sign-in on, to see that a real message
 * arrives with the exact registered wording.
 *
 *   npm run otp:test-send --workspace=api -- +919876543210 SIGN_IN
 *   npm run otp:test-send --workspace=api -- +919876543210 SIGN_IN --dry-run   (AWS checks it, sends nothing)
 *
 * The code in the message is random and is not stored anywhere; nobody can sign in with it.
 */
import { config as loadEnv } from 'dotenv';
import { join } from 'path';
import { readAwsSmsConfig, SMS_PURPOSES, smsText, type SmsPurpose } from '../src/common/otp/aws-sms-config';
import { AwsSmsOtpProvider } from '../src/common/otp/aws-sms-otp.provider';
import { maskPhone, toE164 } from '../src/common/otp/phone';

async function main() {
  // Like prisma.config.ts: apps/api/.env, with variables already set taking precedence.
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  const [rawPhone, rawPurpose = 'SIGN_IN', ...flags] = process.argv.slice(2);
  const phone = toE164(rawPhone ?? '');
  if (!phone) throw new Error('Give the phone number to send to, e.g. +919876543210');
  const purpose = rawPurpose.toUpperCase() as SmsPurpose;
  if (!SMS_PURPOSES.includes(purpose)) throw new Error(`Purpose must be one of ${SMS_PURPOSES.join(', ')}`);
  const { config, problems } = readAwsSmsConfig(process.env);
  if (!config) throw new Error(`The text-message settings are not complete:\n  - ${problems.join('\n  - ')}`);
  const dryRun = flags.includes('--dry-run');

  const preview = smsText(config, purpose, '123456');
  console.log(`Sending a ${purpose} test code to ${maskPhone(phone)} from ${config.senderId} (${config.region})${dryRun ? ' as a dry run' : ''}.`);
  console.log(`Template ${config.templates[purpose].templateId}, entity ${config.entityId}. The message reads (with a random code):\n  ${preview}`);
  const provider = new AwsSmsOtpProvider(config, process.env.JWT_SECRET || 'test-send-only');
  await provider.send(phone, purpose, { dryRun });
  console.log(dryRun ? 'AWS accepted the request (nothing was sent).' : 'Sent. Check the phone; if nothing arrives, check the template text and IDs against the DLT portal.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
