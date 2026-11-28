import { ForbiddenException, Inject, Injectable, Logger, Optional, UnauthorizedException } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import {
  fetchSnsCertificate,
  isSnsUrl,
  parseSnsMessage,
  verifySnsSignature,
  type FetchCertificate,
  type SnsMessage,
} from '../../common/mail/sns-message';

const DEDUPE_SECONDS = 7 * 86_400;

export type SnsReceipt =
  | { kind: 'subscription-confirmed' | 'unsubscribed' | 'duplicate' }
  /** A signed notification for the expected topic, seen for the first time. */
  | { kind: 'notification'; message: SnsMessage };

/**
 * The gate every Amazon SNS webhook goes through. A request body is believed only when it is
 * an SNS message for the topic the caller expects and Amazon's signature on it checks out.
 * Subscription confirmations are answered here, and a redelivered message is reported as a
 * duplicate so its effects happen once.
 */
@Injectable()
export class SnsGateService {
  private readonly logger = new Logger(SnsGateService.name);
  /** Replaced in tests; in production the certificate comes from Amazon over https. */
  fetchCertificate: FetchCertificate = fetchSnsCertificate;
  /** Replaced in tests; confirms a topic subscription by visiting Amazon's link. */
  confirmSubscription: (url: string) => Promise<void> = async (url) => {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`subscription confirmation failed: ${response.status}`);
  };

  constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null) {}

  /** Throws for anything that is not a signed message for `topicArn`. */
  async receive(raw: unknown, topicArn: string): Promise<SnsReceipt> {
    const message = parseSnsMessage(raw);
    if (!message) throw new UnauthorizedException('Not an SNS message');
    // The topic is checked before anything is fetched, so a stranger cannot make us do work.
    if (message.TopicArn !== topicArn) throw new ForbiddenException('Unexpected topic');
    if (!(await verifySnsSignature(message, this.fetchCertificate))) throw new UnauthorizedException('Invalid signature');

    if (message.Type === 'SubscriptionConfirmation') {
      if (!isSnsUrl(message.SubscribeURL)) throw new ForbiddenException('Unexpected confirmation link');
      await this.confirmSubscription(message.SubscribeURL!);
      this.logger.log(`Subscribed to ${topicArn}`);
      return { kind: 'subscription-confirmed' };
    }
    if (message.Type === 'UnsubscribeConfirmation') {
      this.logger.warn(`Unsubscribed from ${topicArn}: its notifications will stop arriving`);
      return { kind: 'unsubscribed' };
    }
    if (!(await this.firstDelivery(message))) return { kind: 'duplicate' };
    return { kind: 'notification', message };
  }

  /** SNS delivers at least once: a message id is acted on once. Without Redis every delivery is processed. */
  private async firstDelivery(message: SnsMessage): Promise<boolean> {
    if (!this.redis) return true;
    try {
      return (await this.redis.set(`sns-message:${message.MessageId}`, '1', 'EX', DEDUPE_SECONDS, 'NX')) === 'OK';
    } catch {
      return true;
    }
  }
}
