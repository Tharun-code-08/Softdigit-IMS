import { clearSuspensionCache } from '../../common/auth/company-suspension';
import { IntakeSendersService } from './intake-senders.service';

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
