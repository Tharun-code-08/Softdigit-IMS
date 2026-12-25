import {
  CreateEmailIdentityCommand,
  DeleteEmailIdentityCommand,
  GetEmailIdentityCommand,
  PutEmailIdentityMailFromAttributesCommand,
  SESv2Client,
} from '@aws-sdk/client-sesv2';
import type { ConfigService } from '@nestjs/config';
import { PLATFORM_MAIL_WAITS } from '../../common/mail/platform-mail.constants';

/**
 * The provider's side of "send from your own domain" (mail plan 3.2): the identity for a domain, the DKIM
 * records the owner publishes, and whether the provider has seen them. It is a small interface so specs
 * replace it; the real one talks to Amazon SES and is only created when something calls it.
 */
export const SES_IDENTITY_CLIENT = Symbol('SES_IDENTITY_CLIENT');

/** How the provider describes a domain identity, with its own words for the statuses (PENDING, SUCCESS, FAILED, TEMPORARY_FAILURE, NOT_STARTED). */
export type SesIdentityState = {
  verifiedForSending: boolean;
  dkimStatus: string | null;
  dkimTokens: string[];
  /** Where the DKIM CNAMEs point, as the provider names it (`<token>.<zone>`); it varies by region. Null when it did not say. */
  dkimHostedZone: string | null;
  mailFromDomain: string | null;
  mailFromStatus: string | null;
};

/** The domain already has an identity at the provider (this account owns it once, for one workspace). */
export class SesIdentityAlreadyExistsError extends Error {
  constructor(readonly domain: string) {
    super(`The mail provider already has an identity for ${domain}.`);
  }
}

export interface SesIdentityClient {
  /** The provider's region: the MAIL FROM records point at its feedback endpoint. Null when it is not configured. */
  region(): string | null;
  create(domain: string, configurationSet?: string): Promise<SesIdentityState>;
  /** Null when the provider has no such identity. */
  get(domain: string): Promise<SesIdentityState | null>;
  setMailFrom(domain: string, mailFromDomain: string): Promise<void>;
  /** Removing one that is already gone is not an error. */
  delete(domain: string): Promise<void>;
}

type AwsError = Error & { name?: string; $metadata?: { httpStatusCode?: number } };
const named = (error: unknown, ...names: string[]) => names.includes((error as AwsError | undefined)?.name ?? '');

type Described = {
  VerifiedForSendingStatus?: boolean;
  DkimAttributes?: { Status?: string; Tokens?: string[]; SigningHostedZone?: string };
  MailFromAttributes?: { MailFromDomain?: string; MailFromDomainStatus?: string };
};

function stateOf(output: Described): SesIdentityState {
  return {
    verifiedForSending: output.VerifiedForSendingStatus === true,
    dkimStatus: output.DkimAttributes?.Status ?? null,
    dkimTokens: output.DkimAttributes?.Tokens ?? [],
    dkimHostedZone: output.DkimAttributes?.SigningHostedZone?.trim().replace(/\.$/, '') || null,
    mailFromDomain: output.MailFromAttributes?.MailFromDomain ?? null,
    mailFromStatus: output.MailFromAttributes?.MailFromDomainStatus ?? null,
  };
}

/** Amazon SES, with the server's own role (the same way mail is sent). The client is built on first use. */
export class AwsSesIdentityClient implements SesIdentityClient {
  private client: SESv2Client | null = null;

  constructor(private readonly config: ConfigService) {}

  region(): string | null {
    const read = (key: string) => String(this.config.get<string>(key) ?? process.env[key] ?? '').trim();
    return read('SES_REGION') || read('AWS_REGION') || read('AWS_DEFAULT_REGION') || null;
  }

  private ses(): SESv2Client {
    const region = this.region();
    if (!region) throw new Error('Sending from your own domain needs SES_REGION (or AWS_REGION) on the server.');
    return (this.client ??= new SESv2Client({ region, requestHandler: { ...PLATFORM_MAIL_WAITS } }));
  }

  async create(domain: string, configurationSet?: string): Promise<SesIdentityState> {
    try {
      const out = await this.ses().send(
        new CreateEmailIdentityCommand({
          EmailIdentity: domain,
          DkimSigningAttributes: { NextSigningKeyLength: 'RSA_2048_BIT' },
          ...(configurationSet ? { ConfigurationSetName: configurationSet } : {}),
        }),
      );
      return stateOf({ VerifiedForSendingStatus: out.VerifiedForSendingStatus, DkimAttributes: out.DkimAttributes });
    } catch (error) {
      if (named(error, 'AlreadyExistsException')) throw new SesIdentityAlreadyExistsError(domain);
      throw error;
    }
  }

  async get(domain: string): Promise<SesIdentityState | null> {
    try {
      return stateOf(await this.ses().send(new GetEmailIdentityCommand({ EmailIdentity: domain })));
    } catch (error) {
      if (named(error, 'NotFoundException')) return null;
      throw error;
    }
  }

  async setMailFrom(domain: string, mailFromDomain: string): Promise<void> {
    // Until the MX record is published, mail keeps going out from the provider's own bounce domain.
    await this.ses().send(new PutEmailIdentityMailFromAttributesCommand({ EmailIdentity: domain, MailFromDomain: mailFromDomain, BehaviorOnMxFailure: 'USE_DEFAULT_VALUE' }));
  }

  async delete(domain: string): Promise<void> {
    try {
      await this.ses().send(new DeleteEmailIdentityCommand({ EmailIdentity: domain }));
    } catch (error) {
      if (!named(error, 'NotFoundException')) throw error;
    }
  }
}
