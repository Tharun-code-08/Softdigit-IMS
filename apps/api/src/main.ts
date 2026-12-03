import './load-env';
import * as path from 'node:path';
import { redactUrl } from './common/utils/redact-url';
import * as express from 'express';
import { ForbiddenException, Logger, ValidationPipe } from '@nestjs/common';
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
      if (allowTunnels && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(origin)) {
        callback(null, true);
        return;
      }
      // An HttpException, so the exceptions filter answers 403 and logs a warning: a plain Error became a 500
      // with a stack trace for every cross-origin probe, flooding error monitoring.
      callback(new ForbiddenException(`Origin ${origin} not allowed by CORS`), false);
    },
    credentials: true,
    // Expose RFC 8594 deprecation headers and request-correlation headers so
    // the SPA can surface them in dev tools / log them, and request warnings
    // (X-Warnings, e.g. an expense over a budget) so it can show them.
    exposedHeaders: ['Deprecation', 'Sunset', 'Link', 'x-request-id', 'traceparent', 'X-Warnings'],
  };
}

const API_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const BULK_IMPORT_PATHS = ['/api/v1/products/bulk-inventory', '/api/v1/products/bulk-upsert'];

/** Upload folders served publicly under /uploads (written by the avatar, product, return and branding services). */
const PUBLIC_UPLOAD_FOLDERS = new Set(['avatars', 'products', 'returns', 'shop-logo', 'company-logo']);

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
  // helmet removes X-Powered-By, but only for requests that reach it: body-parser and static-upload errors are
  // answered earlier and still advertised Express (ZAP rule 10037). Switch it off at the source.
  app.disable('x-powered-by');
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

  // Helmet hardens common HTTP response headers (HSTS, X-Frame-Options, nosniff, ...). Registered before the upload
  // files below so they get the same headers (ASVS V3.4).
  app.use(
    helmet({
      // Set below, so the API docs page can be left out.
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  // The API answers JSON, files and images, never pages a browser should run: nothing may load, run or frame
  // (ASVS V3.4.3). Pages that do render set their own policy, which replaces this one (the Google sign-in return
  // page, google-app-return.page.ts). The Swagger UI needs inline script, so it keeps none.
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!req.path.startsWith('/api/docs')) res.setHeader('Content-Security-Policy', API_CONTENT_SECURITY_POLICY);
    next();
  });

  // Serve uploaded avatars under `/uploads/*` so the SPA can <img src> them.
  // Path matches AvatarStorageService.store() output. Kept outside `api/v1`
  // because these are user-generated static assets, not API endpoints.
  const uploadDir = path.resolve(process.env.UPLOAD_STORAGE_DIR ?? './storage/uploads');
  // Only these folders hold images the apps and PDFs show by URL. Everything else in the
  // upload directory (tenant-<id>/: import source files, generated documents) is private
  // and is read through the API, never served here.
  app.use('/uploads', (req: express.Request, res: express.Response, next: express.NextFunction) => {
    let relative: string;
    try {
      relative = path.posix.normalize(decodeURIComponent(req.path));
    } catch {
      res.status(400).end();
      return;
    }
    const folder = relative.split('/').filter(Boolean)[0];
    if (!folder || !PUBLIC_UPLOAD_FOLDERS.has(folder)) {
      res.status(404).end();
      return;
    }
    next();
  });
  app.useStaticAssets(uploadDir, {
    prefix: '/uploads/',
    index: false,
    dotfiles: 'deny',
    // Helmet already sets nosniff; kept here so the guarantee does not depend on middleware order: uploads are
    // validated as PNG/JPEG/WebP and must never be sniffed into an executable type.
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  });

  app.setGlobalPrefix('api/v1');

  const cookieSecret = process.env.COOKIE_SECRET?.trim();
  app.use(cookieParser(cookieSecret && cookieSecret.length > 0 ? cookieSecret : undefined));

  app.use(
    requestContextMiddleware(({ req, res, requestId, traceparent, startedAt, userId, shopId }) => {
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
        }),
      );
    }),
  );
  app.enableCors(corsOptions());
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
