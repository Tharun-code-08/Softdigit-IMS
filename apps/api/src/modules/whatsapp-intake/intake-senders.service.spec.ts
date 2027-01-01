import { clearSuspensionCache } from '../../common/auth/company-suspension';
import { IntakeSendersService } from './intake-senders.service';

describe('IntakeSendersService.identify', () => {
  it.each([
    ['linked staff', { findUnique: { userId: 'u1', companyId: 'company-shut', status: 'ACTIVE' } }, null],
    ['a mapped supplier', { findUnique: null }, { companyId: 'company-shut', isActive: true, kind: 'SUPPLIER', userId: null, customerId: null }],
  ])('takes nothing from %s of a closed workspace', async (_who, link, mapped) => {
    const prisma = {
      company: { findUnique: jest.fn().mockResolvedValue({ suspendedAt: new Date(), isActive: true }) },
      userChannelLink: { findUnique: jest.fn().mockResolvedValue(link.findUnique) },
      whatsAppIntakeSender: { findUnique: jest.fn().mockResolvedValue(mapped), findMany: jest.fn().mockResolvedValue(mapped ? [mapped] : []) },
    };
    clearSuspensionCache('company-shut');
    await expect(new IntakeSendersService(prisma as never).identify('own-number', '919876543210', 'company-shut')).resolves.toBeNull();
    clearSuspensionCache('company-shut');
  });
});

describe('IntakeSendersService.requestUser', () => {
  it('does not act for anybody in a closed workspace', async () => {
    const prisma = {
      company: { findUnique: jest.fn().mockResolvedValue({ suspendedAt: new Date(), isActive: true }) },
      user: { findUnique: jest.fn() },
    };
    clearSuspensionCache('company-closed');
    await expect(new IntakeSendersService(prisma as never).requestUser('user-1', 'company-closed')).resolves.toBeNull();
    clearSuspensionCache('company-closed');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
