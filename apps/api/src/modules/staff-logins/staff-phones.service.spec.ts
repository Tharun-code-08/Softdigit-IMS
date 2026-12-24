import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { StaffPhonesService } from './staff-phones.service';

/** Who may decide about a phone. What a decision does is tested on a real database: test/hr-app-phones.e2e-spec.ts. */
describe('phones: who may do what', () => {
  const prisma = { $transaction: jest.fn(), employee: { findFirst: jest.fn() } };
  const service = new StaffPhonesService(prisma as never, {} as never);
  const actor = (extra: Partial<RequestUser> = {}) => ({ id: 'u1', companyId: 'c1', role: RoleName.OWNER, permissions: ['employee:write'], ...extra }) as RequestUser;

  afterEach(() => expect(prisma.$transaction).not.toHaveBeenCalled());

  it.each(Object.values(RoleName).filter((role) => role !== RoleName.OWNER))('%s cannot approve a phone, not even their own', async (role) => {
    await expect(service.approve(actor({ role }), 'e1', 'p1')).rejects.toThrow('Only the Owner and HR can approve a phone.');
  });

  it.each([{ apiKeyId: 'k1' }, { supportSessionId: 's1' }])('nothing works with an API key or through support access: %j', async (extra) => {
    for (const step of [() => service.list(actor(extra), 'e1'), () => service.approve(actor(extra), 'e1', 'p1'), () => service.signOut(actor(extra), 'e1', 'p1')]) {
      await expect(step()).rejects.toThrow('signed-in person');
    }
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });
});
