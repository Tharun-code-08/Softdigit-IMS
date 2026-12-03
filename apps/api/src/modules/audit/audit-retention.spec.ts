import { AuditService, MIN_AUDIT_LOG_RETENTION_DAYS } from './audit.service';
import type { PrismaService } from '../../prisma/prisma.service';

describe('AuditService.clearOldLogs retention floor (DPDP Rules 2025, Rule 8(3))', () => {
  function setup() {
    const deleteMany = jest.fn().mockResolvedValue({ count: 4 });
    const prisma = { auditLog: { deleteMany } } as unknown as PrismaService;
    return { service: new AuditService(prisma), deleteMany };
  }

  it('keeps a year of logs by default', async () => {
    const { service, deleteMany } = setup();
    const before = Date.now();

    await expect(service.clearOldLogs()).resolves.toBe(4);

    const cutoff: Date = deleteMany.mock.calls[0][0].where.createdAt.lt;
    const ageDays = (before - cutoff.getTime()) / 86_400_000;
    expect(MIN_AUDIT_LOG_RETENTION_DAYS).toBe(365);
    expect(ageDays).toBeGreaterThanOrEqual(364.9);
  });

  it.each([0, 30, 90, 364, Number.NaN])('refuses to keep only %p days', async (days) => {
    const { service, deleteMany } = setup();

    await expect(service.clearOldLogs(days)).rejects.toThrow(RangeError);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('allows a longer retention', async () => {
    const { service, deleteMany } = setup();

    await service.clearOldLogs(3 * 365);

    expect(deleteMany).toHaveBeenCalledTimes(1);
  });
});
