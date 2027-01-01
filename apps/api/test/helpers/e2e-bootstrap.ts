import { HAS_EXPLICIT_DATABASE_URL, restoreExplicitEnv } from './e2e-env';
import '../../src/load-env';
import { INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getOptionsToken } from '@nestjs/throttler';
import cookieParser = require('cookie-parser');
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { RequestValidationPipe } from '../../src/common/pipes/request-validation.pipe';
import { ResponseEnvelopeInterceptor } from '../../src/common/interceptors/response-envelope.interceptor';
import { requestContextMiddleware } from '../../src/common/context/request-context.middleware';
import { MarketplaceRefusal } from '../../src/modules/crm/marketplaces/connector';
import { MarketplaceWeb } from '../../src/modules/crm/marketplaces/marketplace-web';
import { TenantContext } from '../../src/common/tenant/tenant-context';

export const E2E_DB_ENABLED = HAS_EXPLICIT_DATABASE_URL;

let _sharedApp: INestApplication | null = null;

export async function getSharedE2eApp(): Promise<INestApplication> {
  if (!_sharedApp) {
    _sharedApp = await createE2eApp();
  }
  return _sharedApp;
}

/**
 * Builds the app and starts its HTTP server outside any TenantContext, the way
 * production starts. Test code runs with explicit system access (see
 * system-access.ts), but the app must not inherit it: requests, timers and
 * workers start with no context, so strict tenant-context mode (the default)
 * tests the app's own entry points.
 */
export function createE2eApp(options: { throttler?: Record<string, unknown> } = {}): Promise<INestApplication> {
  return TenantContext.exit(() => buildE2eApp(options));
}

/** Listens on an ephemeral port so supertest reuses this server instead of listening inside a test. */
export async function listenOutsideTenantContext(app: INestApplication): Promise<void> {
  const server = app.getHttpServer() as import('http').Server;
  if (server.listening) return;
  await TenantContext.exit(
    () => new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    }),
  );
}

async function buildE2eApp(options: { throttler?: Record<string, unknown> } = {}): Promise<INestApplication> {
  restoreExplicitEnv();
  // Surface internal error details in e2e: failed requests then carry the app's own
  // error message and stack in the response body, which the CI logs show directly.
  process.env.NODE_ENV = process.env.NODE_ENV || 'test';
  process.env.APP_DEBUG = 'true';
  // The suites share one client IP and log in far more often than the per-IP
  // brute-force limits allow, so rate limiting is disabled for e2e apps. A suite that tests the limit itself passes
  // its own throttler options.
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(getOptionsToken())
    .useValue(options.throttler ?? { throttlers: [{ name: 'global', ttl: 60_000, limit: 1 }], skipIf: () => true })
    // No test ever asks a real marketplace, whatever connection another suite left behind. A suite that needs answers spies on it.
    .overrideProvider(MarketplaceWeb)
    .useValue({ ask: async () => { throw new MarketplaceRefusal('DOWN'); } })
    .compile();
  // rawBody as in main.ts, so signed webhooks (Razorpay) verify in e2e too.
  const app = moduleRef.createNestApplication({ rawBody: true });
  app.use(cookieParser(process.env.COOKIE_SECRET ?? 'test-secret-key-for-e2e-only'));
  app.use(requestContextMiddleware());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new RequestValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor(app.get(Reflector)));
  await app.init();
  await listenOutsideTenantContext(app);
  return app;
}
