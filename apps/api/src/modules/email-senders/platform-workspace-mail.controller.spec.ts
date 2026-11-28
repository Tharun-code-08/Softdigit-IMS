import { BadRequestException, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformWorkspaceMailController } from './platform-workspace-mail.controller';

/** Pausing and resuming a workspace's address is a platform admin's call, and a pause says why. */
const admin = { id: 'a1', email: 'admin@softdigit.test' } as RequestUser;
const COMPANY = '11111111-2222-4333-8444-555555555555';

function setup(result = true) {
  const workspaceMail = { suspend: jest.fn().mockResolvedValue(result), resume: jest.fn().mockResolvedValue(result), listForPlatform: jest.fn().mockResolvedValue([{ name: 'ramraj' }]) };
  return { controller: new PlatformWorkspaceMailController(workspaceMail as never), workspaceMail };
}

describe('PlatformWorkspaceMailController', () => {
  it('is for platform admins only', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PlatformWorkspaceMailController)).toEqual([PlatformAdminGuard]);
  });

  it('lists the addresses', async () => {
    await expect(setup().controller.list()).resolves.toEqual([{ name: 'ramraj' }]);
  });

  it('pauses with a reason the owner will see, and who paused it', async () => {
    const { controller, workspaceMail } = setup();
    await expect(controller.pause(COMPANY, { reason: ' Reported for spam ' }, admin)).resolves.toEqual({ ok: true, status: 'SUSPENDED' });
    expect(workspaceMail.suspend).toHaveBeenCalledWith(COMPANY, 'Reported for spam (paused by admin@softdigit.test)');
  });

  it('does not pause without a reason', async () => {
    const { controller, workspaceMail } = setup();
    await expect(controller.pause(COMPANY, {}, admin)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.pause(COMPANY, { reason: '   ' }, admin)).rejects.toBeInstanceOf(BadRequestException);
    expect(workspaceMail.suspend).not.toHaveBeenCalled();
  });

  it('says so when there is nothing to pause or resume', async () => {
    const { controller } = setup(false);
    await expect(controller.pause(COMPANY, { reason: 'x' }, admin)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.resume(COMPANY)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('resumes a paused address', async () => {
    const { controller, workspaceMail } = setup();
    await expect(controller.resume(COMPANY)).resolves.toEqual({ ok: true, status: 'ACTIVE' });
    expect(workspaceMail.resume).toHaveBeenCalledWith(COMPANY);
  });
});
