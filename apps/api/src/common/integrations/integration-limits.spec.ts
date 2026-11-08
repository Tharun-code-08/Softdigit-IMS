import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { assertIntegrationLimit, connectionLimit, secretLimit } from './integration-limits';

describe('integration limits', () => {
  it('reads the per-company limits, falling back on anything that is not a positive integer', () => {
    expect(connectionLimit({})).toBe(50);
    expect(secretLimit({})).toBe(100);
    expect(connectionLimit({ MAX_CONNECTIONS_PER_COMPANY: '3' })).toBe(3);
    expect(secretLimit({ MAX_SECRETS_PER_COMPANY: '0' })).toBe(100);
    expect(connectionLimit({ MAX_CONNECTIONS_PER_COMPANY: 'many' })).toBe(50);
  });

  it('locks the company and kind, then refuses a create past the limit', async () => {
    const tx = { $executeRaw: jest.fn(async () => 1) } as unknown as Prisma.TransactionClient;
    await expect(assertIntegrationLimit(tx, 'connections', 'co-1', 2, async () => 1)).resolves.toBeUndefined();
    const error = await assertIntegrationLimit(tx, 'connections', 'co-1', 2, async () => 2).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toMatchObject({ code: 'INTEGRATION_LIMIT_REACHED', limit: 2 });
    // The lock key names the kind and the company, so other kinds and companies don't wait on it.
    const [strings, key] = (tx.$executeRaw as jest.Mock).mock.calls[0] as [TemplateStringsArray, string];
    expect(strings.join('?')).toContain('pg_advisory_xact_lock');
    expect(key).toBe('integration-limit:connections:co-1');
  });
});
