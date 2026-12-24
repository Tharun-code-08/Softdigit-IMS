import { Logger } from '@nestjs/common';
import { PinpointSMSVoiceV2Client, SendTextMessageCommand } from '@aws-sdk/client-pinpoint-sms-voice-v2';
import type { PhoneVerificationPurpose } from '@prisma/client';
import { createHash, createHmac, randomInt, timingSafeEqual } from 'crypto';
import { smsText, type AwsSmsConfig, type SmsPurpose } from './aws-sms-config';
import type { OtpProvider } from './otp-provider';
import { maskPhone } from './phone';

/** The smallest piece of the AWS client this provider uses (a stand-in is passed in tests). */
export type SmsSender = Pick<PinpointSMSVoiceV2Client, 'send'>;

/** A send that did not go out: the caller tells the person to try again or sign in another way. */
export class SmsSendError extends Error {
  constructor(readonly reason: string) {
    super(`Text message not sent: ${reason}`);
  }
}

/**
 * Text-message codes through AWS End User Messaging SMS (mobile roadmap A7). The code is made
 * here, sent once, and only a keyed hash is kept (HMAC with a key derived from the server's
 * JWT secret): a plain hash of a 6-digit code could be reversed instantly by anyone able to read
 * the table while the code is live. On the DLT route every message names the DLT entity and the
 * purpose's template, and uses that template's registered text with only the code filled in.
 * On the ILDO route the message names no sender, entity or template: AWS then sends it over
 * international routes, from a shared short code.
 */
export class AwsSmsOtpProvider implements OtpProvider {
  readonly name = 'aws-sms';
  private readonly logger = new Logger('AwsSmsOtpProvider');
  private readonly hashKey: Buffer;

  constructor(
    private readonly config: AwsSmsConfig,
    hashSecret: string,
    private readonly client: SmsSender = new PinpointSMSVoiceV2Client({
      region: config.region,
      // Without keys the AWS SDK signs with the server's own role (its default credentials).
      ...(config.accessKeyId && config.secretAccessKey
        ? { credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } }
        : {}),
    }),
  ) {
    if (!hashSecret) throw new Error('The text-message provider needs JWT_SECRET to protect stored codes.');
    this.hashKey = createHash('sha256').update(`otp-code:${hashSecret}`).digest();
  }

  private hash(code: string): string {
    return createHmac('sha256', this.hashKey).update(code).digest('hex');
  }

  async send(phoneE164: string, purpose: PhoneVerificationPurpose, options: { dryRun?: boolean } = {}) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    // Two-step codes, at sign-in and on the HR pages, use the sign-in template (the same registered wording).
    const smsPurpose = (purpose === 'MFA' || purpose === 'HR_ACCESS' ? 'SIGN_IN' : purpose) as SmsPurpose;
    const template = this.config.templates[smsPurpose];
    if (!template) throw new SmsSendError(`no template for ${purpose}`);
    const { senderId, entityId } = this.config;
    const dlt = this.config.route === 'dlt' && senderId && entityId && template.templateId
      ? { OriginationIdentity: senderId, DestinationCountryParameters: { IN_ENTITY_ID: entityId, IN_TEMPLATE_ID: template.templateId } }
      : null;
    if (this.config.route === 'dlt' && !dlt) throw new SmsSendError(`the DLT values for ${purpose} are missing`);
    try {
      const result = await this.client.send(new SendTextMessageCommand({
        DestinationPhoneNumber: phoneE164,
        MessageBody: smsText(this.config, smsPurpose, code),
        MessageType: 'TRANSACTIONAL',
        ...(dlt ?? {}),
        ...(this.config.configurationSet ? { ConfigurationSetName: this.config.configurationSet } : {}),
        ...(options.dryRun ? { DryRun: true } : {}),
      }));
      this.logger.log(`${purpose} code sent to ${maskPhone(phoneE164)} (message ${result.MessageId ?? 'unknown'}${options.dryRun ? ', dry run' : ''})`);
    } catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      this.logger.error(`${purpose} code to ${maskPhone(phoneE164)} not sent: ${reason}`);
      throw new SmsSendError(reason);
    }
    return { codeHash: this.hash(code) };
  }

  async verify(challenge: { codeHash: string | null }, code: string) {
    if (!challenge.codeHash || !/^\d{6}$/.test(code)) return false;
    const a = Buffer.from(this.hash(code));
    const b = Buffer.from(challenge.codeHash);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
