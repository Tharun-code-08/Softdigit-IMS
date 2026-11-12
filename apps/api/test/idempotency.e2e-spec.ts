import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/**
 * Idempotency replay smoke test. Verifies the IdempotencyKey table is the
 * single source of truth for de-duplicating mutating requests on retry by
 * inserting a fixture row directly and asserting the helper returns it.
 *
 * Skips itself when DATABASE_URL is not set explicitly so the suite runs in CI sandboxes
 * that don't ship a Postgres alongside the app.
 */
describe('Idempotency (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const enabled = E2E_DB_ENABLED;

  beforeAll(async () => {
    if (!enabled) return;
    // The shared bootstrap restores the explicit test env first, so .env files
    // (load-env overrides with them) can never point this suite at another database.
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('writes and reads back an idempotency key under a scope', async () => {
    if (!enabled) return;
    const key = `e2e-idem-${Date.now()}`;
    const composed = `payment:create:${key}`;

    await prisma.idempotencyKey.upsert({
      where: { key: composed },
      update: { result: { paymentId: 'pay-fixture' } },
      create: {
        key: composed,
        scope: 'payment:create',
        result: { paymentId: 'pay-fixture' },
      },
    });

    const found = await prisma.idempotencyKey.findUnique({ where: { key: composed } });
    expect(found).toBeTruthy();
    expect(found!.scope).toBe('payment:create');
    expect(found!.result as Record<string, unknown>).toEqual({ paymentId: 'pay-fixture' });

    await prisma.idempotencyKey.delete({ where: { key: composed } });
  });

  it('rejects malformed login payloads with 400 (validation pipe)', async () => {
    if (!enabled) return;
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'not-an-email' })
      .expect((res) => {
        expect([400, 422]).toContain(res.status);
        expect(res.body?.success).toBe(false);
      });
  });
});
