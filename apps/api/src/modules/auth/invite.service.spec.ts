import { ForbiddenException } from '@nestjs/common';
import { createHash } from 'crypto';
import { HrOffice } from '../../common/auth/hr-office.service';
import { InviteService } from './invite.service';

describe('InviteService.accept', () => {
  it('refuses an invitation for an allowlisted platform admin email', async () => {
    const token = 'invite-token';
    const invite = {
      id: 'inv-1',
      email: 'root@platform.test',
      tokenHash: createHash('sha256').update(token).digest('hex'),
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      roleId: 'role-staff',
      shopId: 'shop-1',
      role: { name: 'STAFF' },
      shop: null,
      invitedBy: null,
    };
    const prisma = {
      userInvitation: { findUnique: jest.fn().mockResolvedValue(invite), findFirst: jest.fn().mockResolvedValue(invite) },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(),
    } as any;
    const config = { get: jest.fn((key: string) => (key === 'PLATFORM_ADMIN_EMAILS' ? 'root@platform.test' : undefined)) } as any;
    const service = new InviteService(prisma, config, {} as any, {} as any, new HrOffice({ isEnabled: async () => true } as never));

    await expect(service.accept({ token, password: 'long-enough-pass' } as any, {} as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
