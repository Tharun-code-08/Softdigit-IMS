import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PolicyService } from './policy.service';

const COMPANY = 'company-1';
const validInput = { name: 'Turn it on', condition: { fact: 'x', op: 'eq', value: 1 }, action: { enabled: true } } as never;

function build() {
  const prisma = {
    notificationPolicy: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'p1' }),
      update: jest.fn().mockResolvedValue({ id: 'p1' }),
      delete: jest.fn().mockResolvedValue({ id: 'p1' }),
    },
  };
  const redis = { incr: jest.fn().mockResolvedValue(1), get: jest.fn().mockResolvedValue(null), set: jest.fn() };
  return { service: new PolicyService(prisma as never, redis as never), table: prisma.notificationPolicy };
}

/** Feature flags share this table and are platform-only, so the policy API must not reach them. */
describe('PolicyService and feature flag rows', () => {
  it('refuses to create a policy in the feature-flag scope', async () => {
    const { service, table } = build();
    const input = Object.assign({}, validInput, { scope: 'feature-flag', name: 'ai-advisor' });
    await expect(service.create(COMPANY, input)).rejects.toBeInstanceOf(BadRequestException);
    expect(table.create).not.toHaveBeenCalled();
  });

  it('refuses to move a policy into the feature-flag scope', async () => {
    const { service, table } = build();
    table.findFirst.mockResolvedValue({ id: 'p1', scope: 'dunning' });
    await expect(service.update(COMPANY, 'p1', { scope: 'feature-flag' })).rejects.toBeInstanceOf(BadRequestException);
    expect(table.update).not.toHaveBeenCalled();
  });

  it.each(['update', 'remove'] as const)('%s cannot find a flag row by id', async (method) => {
    const { service, table } = build();
    await expect(
      method === 'update' ? service.update(COMPANY, 'flag-row', { enabled: true }) : service.remove(COMPANY, 'flag-row'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(table.findFirst).toHaveBeenCalledWith({
      where: { id: 'flag-row', companyId: COMPANY, scope: { not: 'feature-flag' } },
    });
    expect(table.update).not.toHaveBeenCalled();
    expect(table.delete).not.toHaveBeenCalled();
  });

  it('list leaves flag rows out, with or without a scope filter', async () => {
    const { service, table } = build();
    await service.list(COMPANY);
    expect(table.findMany.mock.calls[0][0].where).toEqual({ companyId: COMPANY, AND: [{ scope: { not: 'feature-flag' } }] });
    await service.list(COMPANY, 'feature-flag');
    expect(table.findMany.mock.calls[1][0].where).toEqual({
      companyId: COMPANY,
      AND: [{ scope: { not: 'feature-flag' } }, { scope: 'feature-flag' }],
    });
  });

  it('still creates ordinary policies', async () => {
    const { service, table } = build();
    await service.create(COMPANY, Object.assign({}, validInput, { scope: 'dunning', action: {} }));
    expect(table.create).toHaveBeenCalledTimes(1);
  });
});
