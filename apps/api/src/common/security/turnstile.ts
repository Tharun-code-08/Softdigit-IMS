import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { request } from 'undici';

const logger = new Logger('Turnstile');

/**
 * Verifies a Cloudflare Turnstile token with siteverify. Skipped when
 * TURNSTILE_SECRET_KEY is unset (local development). One copy for every
 * public form: sign-up, invitations and the trial.
 */
export async function verifyTurnstile(config: ConfigService, responseToken?: string): Promise<void> {
  const secret = config.get<string>('TURNSTILE_SECRET_KEY')?.trim();
  if (!secret) return;
  if (!responseToken) throw new BadRequestException('Captcha verification failed. Please try again.');
  try {
    const { statusCode, body } = await request('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: responseToken }).toString(),
    });
    if (statusCode >= 500) throw new ServiceUnavailableException('Captcha verification is unavailable. Try again.');
    const payload = (await body.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!payload.success) {
      logger.warn(`Turnstile verification failed: ${JSON.stringify(payload['error-codes'] ?? [])}`);
      throw new BadRequestException('Captcha verification failed. Please try again.');
    }
  } catch (err) {
    if (err instanceof BadRequestException || err instanceof ServiceUnavailableException) throw err;
    logger.error(`Turnstile verify error: ${(err as Error).message}`);
    throw new ServiceUnavailableException('Captcha verification is unavailable. Try again.');
  }
}
