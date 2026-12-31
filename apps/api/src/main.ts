import './load-env';
import * as path from 'node:path';
import { redactUrl } from './common/utils/redact-url';
import * as express from 'express';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser = require('cookie-parser');
import helmet from 'helmet';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { AppModule } from './app.module';
import { requestContextMiddleware } from './common/context/request-context.middleware';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { DeprecationInterceptor } from './common/interceptors/deprecation.interceptor';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';
import { initSentry } from './common/observability/sentry';
import { publicUploadsRouter, UPLOAD_URL_PREFIXES } from './common/upload/public-uploads';

function webCorsOrigin(): string[] {
  const raw = process.env.WEB_ORIGIN?.trim();
  if (raw) {
    const list = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length > 0) return list;
  }
  return defaultWebOrigins();
}

function defaultWebOrigins(): string[] {
  return [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5200',
    'http://127.0.0.1:5200',
  ];
}

// The Tauri desktop shell serves the web bundle from these fixed origins
// (http://tauri.localhost on Windows, tauri://localhost on macOS/Linux). The
// desktop client authenticates with bearer + body refresh tokens (the
// /auth/mobile/* routes), never cookies, so allowing them adds no CSRF surface.
const DESKTOP_APP_ORIGINS = ['http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost'];

function envFlag(name: string): boolean {
  const flag = String(process.env[name] ?? '').toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'yes';
}

// Explicit opt-in only (matches .env.example and env.validation). Credentialed
// CORS for any *.trycloudflare.com page must never be on by default, including
// on staging where NODE_ENV is not 'production'.
function tunnelOriginsAllowed(): boolean {
  return envFlag('ALLOW_TUNNEL_ORIGINS');
}

// Swagger UI and the OpenAPI document are on by default outside production.
// In production they are only served when ENABLE_SWAGGER=true.
function swaggerEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' || envFlag('ENABLE_SWAGGER');
}

function corsOptions(): CorsOptions {
  const allowList = webCorsOrigin();
  const allowTunnels = tunnelOriginsAllowed();
  return {
    origin: (origin, callback) => {
      // Non-browser/CLI requests may not send Origin header.
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowList.includes(origin) || DESKTOP_APP_ORIGINS.includes(origin)) {
        callback(null, true);
        return;
      }
      // Outside production, a phone or tablet on the office Wi-Fi opens the dev
      // site through the machine's LAN IP (vite --host): let private-network
      // origins through, whatever port the dev server picked.
      if (process.env.NODE_ENV !== 'production') {
        try {
          const host = new URL(origin).hostname;
          if (/^(10\.|127\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|localhost$)/.test(host)) {
            callback(null, true);
            return;
          }
        } catch {
          // Not a parseable URL: the normal allowlist rules apply.
        }
      }
      if (allowTunnels && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} not allowed by CORS`), false);
    },
    credentials: true,
    // Expose RFC 8594 deprecation headers and request-correlation headers so
    // the SPA can surface them in dev tools / log them, and request warnings
    // (X-Warnings, e.g. an expense over a budget) so it can show them. The desktop
    // app is another origin, and without Content-Disposition it cannot read the name of a file.
    exposedHeaders: ['Deprecation', 'Sunset', 'Link', 'x-request-id', 'traceparent', 'X-Warnings', 'X-Export-Truncated', 'Content-Disposition'],
  };
}

const BULK_IMPORT_PATHS = ['/api/v1/products/bulk-inventory', '/api/v1/products/bulk-upsert'];

/** Upload folders served publicly under /uploads (written by the avatar, product, return and branding services). */
async function bootstrap() {
  // Sentry must initialize before NestFactory.create so any boot-time errors
  // are captured. No-op when SENTRY_DSN is unset.
  initSentry();

  // rawBody: true keeps the raw request buffer available for Razorpay webhook
  // signature verification (see billing-webhook.controller.ts).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  // Behind Cloudflare -> nginx. nginx rewrites X-Forwarded-For to Cloudflare's
  // CF-Connecting-IP (a single, non-client-spoofable value), so trusting exactly
  // one proxy hop makes req.ip the real client IP. Without this, every request
  // looks like it comes from nginx (127.0.0.1): the ThrottlerGuard buckets all
  // clients into one shared rate limit (spurious 429s) and audit logs record the
  // wrong IP.
  app.set('trust proxy', 1);
  const httpLogger = new Logger('Http');

  // Body parsing runs before auth and throttling, so keep the default small.
  // Only the bulk product/inventory imports take large JSON; they get their
  // own 50 MB parser first (a parsed body is skipped by the next parser).
  // useBodyParser keeps the rawBody capture above for webhook signatures.
  for (const path of BULK_IMPORT_PATHS) {
    app.use(path, express.json({ limit: '50mb' }));
  }
  app.useBodyParser('json', { limit: '2mb' });
  app.useBodyParser('urlencoded', { limit: '2mb', extended: true });

  // Drain SIGTERM/SIGINT through Nest's lifecycle so PrismaService.onModuleDestroy
  // and BullShutdownService.beforeApplicationShutdown can finish in-flight work
  // before the process exits.
  app.enableShutdownHooks();

  // Stop accepting new connections immediately on shutdown signal so the load
  // balancer drains in-flight requests to this instance while Nest tears down.
  const shutdownLogger = new Logger('Shutdown');
  const DRAIN_TIMEOUT_MS = Number(process.env.SHUTDOWN_DRAIN_MS ?? 10_000);

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      shutdownLogger.log(`Received ${signal} — draining for up to ${DRAIN_TIMEOUT_MS}ms`);
      const server = app.getHttpServer();
      server.close(() => {
        shutdownLogger.log('All connections drained');
      });
      setTimeout(() => {
        shutdownLogger.warn('Drain timeout exceeded — forcing shutdown');
        process.exit(1);
      }, DRAIN_TIMEOUT_MS).unref();
    });
  }

  // Serve uploaded images under `/uploads/*` (the address stored with each image) and again
  // under `/api/v1/uploads/*`, for deployments whose proxy forwards only `/api/v1` to the API.
  // Kept outside the Nest routes because these are user-generated static assets.
  const uploadDir = path.resolve(process.env.UPLOAD_STORAGE_DIR ?? './storage/uploads');
  const uploads = publicUploadsRouter(uploadDir);
  for (const prefix of UPLOAD_URL_PREFIXES) app.use(prefix, uploads);

  app.setGlobalPrefix('api/v1');

  // Helmet hardens common HTTP response headers (HSTS, X-Frame-Options, etc.).
  // CSP is left disabled by default because this API is not the document host
  // (the SPA is served separately and configures its own CSP).
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  const cookieSecret = process.env.COOKIE_SECRET?.trim();
  app.use(cookieParser(cookieSecret && cookieSecret.length > 0 ? cookieSecret : undefined));

  app.use(
    requestContextMiddleware(({ req, res, requestId, traceparent, startedAt, userId, shopId, client, appVersion }) => {
      // Emit one structured JSON log line per HTTP request. The NestJS
      // logger pipeline serialises each call via its own formatter, so we
      // pre-stringify to keep the payload as a single JSON object that can
      // be ingested by Loki/CloudWatch/etc.
      httpLogger.log(
        JSON.stringify({
          event: 'http_request',
          requestId,
          traceparent,
          method: req.method,
          path: redactUrl(req.originalUrl ?? req.url),
          statusCode: res.statusCode,
          latencyMs: Date.now() - startedAt,
          userId,
          shopId,
          // Phone apps only: which one, and which build.
          ...(client ? { client, appVersion } : {}),
        }),
      );
    }),
  );
  const cors = corsOptions();
  // The pages of lead forms and of feedback post to this server itself: no other site is let in, and our own address is not refused.
  app.enableCors((req: { url?: string }, done: (error: Error | null, options: CorsOptions) => void) => done(null, /^\/api\/v1\/public\/crm\/(forms|feedback)\//.test(req.url ?? '') ? { origin: false } : cors));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  const reflector = app.get(Reflector);
  // Deprecation runs before the envelope so headers are already on the response
  // when the envelope writes the JSON body.
  app.useGlobalInterceptors(
    new DeprecationInterceptor(reflector),
    new ResponseEnvelopeInterceptor(reflector),
  );

  if (swaggerEnabled()) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('SoftdigitIMS API')
      .setVersion('1.0')
      .addBearerAuth()
      .addCookieAuth('refresh')
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  // Prefer platform-provided PORT, fall back to API_PORT/.env and default 3000.
  // Bind 0.0.0.0 so phones/emulators on the LAN can reach the API (not only 127.0.0.1).
  const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3000);
  const host = process.env.API_HOST?.trim() || '0.0.0.0';
  await app.listen(port, host);
  httpLogger.log(`API listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);

  // Build identity: emit once at startup so "deployed" can be told apart from
  // "actually running the intended build". Populated by deploy.sh (--update-env).
  httpLogger.log(
    JSON.stringify({
      event: 'app_startup',
      commitSha: process.env.APP_COMMIT_SHA ?? 'unknown',
      buildTime: process.env.APP_BUILD_TIME ?? 'unknown',
      version: process.env.APP_VERSION ?? process.env.npm_package_version ?? 'unknown',
      nodeEnv: process.env.NODE_ENV ?? 'unknown',
      port,
    }),
  );
}

bootstrap();
