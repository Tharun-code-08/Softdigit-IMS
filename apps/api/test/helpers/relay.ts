import type { INestApplication } from '@nestjs/common';
import { EventRelayService } from '../../src/common/event-platform/event-relay.service';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';

/**
 * Runs the outbox relay and waits until the company has no event left to
 * deliver: none PENDING, and none FAILED and due again. The app also runs the
 * relay itself every 5 s (a BullMQ repeatable job). When that run claims an
 * event first, a tick here skips the locked row and returns at once, and the
 * row keeps its status until the other run commits. Waiting for the status to
 * change, rather than reading straight after a tick, keeps tests from seeing a
 * half-handled event.
 */
export async function settleRelay(app: INestApplication, companyId: string, timeoutMs = 10_000): Promise<void> {
  const relay = app.get(EventRelayService);
  const prisma = app.get(PrismaService);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await TenantContext.runWithSystemAccess(() => relay.tick());
    const waiting = await TenantContext.runWithSystemAccess(() =>
      prisma.outboxEvent.count({
        where: {
          companyId,
          OR: [{ status: 'PENDING' }, { status: 'FAILED', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] }],
        },
      }),
    );
    if (!waiting) return;
    if (Date.now() > deadline) throw new Error(`${waiting} outbox event(s) of company ${companyId} were not delivered within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
