import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { PLATFORM_STEP_UP_HEADER, signInFingerprint, signPlatformStepUpPass } from '../../src/common/auth/platform-step-up';

/** The user id an access token names (the e2e app signs it; no need to verify here). */
function subjectOf(token: string): string {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).sub as string;
}

/** A platform step-up pass for this admin's sign-in, as /platform/step-up/verify would give it (release 13). */
export function platformStepUpPass(app: INestApplication, token: string): string {
  return signPlatformStepUpPass(app.get(ConfigService), subjectOf(token), signInFingerprint(`Bearer ${token}`)!).token;
}

/** An admin agent that sends a step-up pass with every request: for suites that test what a confirmed change does. */
export function authedWithStepUp(app: INestApplication, token: string) {
  return request.agent(app.getHttpServer()).set('Authorization', `Bearer ${token}`).set(PLATFORM_STEP_UP_HEADER, platformStepUpPass(app, token));
}
