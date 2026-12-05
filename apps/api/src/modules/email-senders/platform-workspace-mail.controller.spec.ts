import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformWorkspaceMailController } from './platform-workspace-mail.controller';

/** Pausing and resuming a workspace's address is a platform admin's call, with a reason and a request id (release 7). */
const admin = { id: 'a1', email: 'admin@softdigit.test' } as RequestUser;
const COMPANY = '11111111-2222-4333-8444-555555555555';
const REQUEST = '22222222-3333-4444-8555-666666666666';

function setup() {
  const workspaceMail = { listForPlatform: jest.fn().mockResolvedValue([{ name: 'ramraj' }]) };
  const comms = { setWorkspaceMail: jest.fn().mockResolvedValue({ ok: true }) };
  return { controller: new PlatformWorkspaceMailController(workspaceMail as never, comms as never), comms };
}

describe('PlatformWorkspaceMailController', () => {
  it('is for platform admins only', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PlatformWorkspaceMailController)).toEqual([PlatformAdminGuard]);
  });

  it('lists the addresses', async () => {
    await expect(setup().controller.list()).resolves.toEqual([{ name: 'ramraj' }]);
  });

  it('pauses and resumes through the audited service, with the reason trimmed', async () => {
    const { controller, comms } = setup();
    await controller.pause(COMPANY, { reason: ' Reported for spam ', requestId: REQUEST }, admin);
    expect(comms.setWorkspaceMail).toHaveBeenCalledWith(admin, COMPANY, true, 'Reported for spam', REQUEST);
    await controller.resume(COMPANY, { reason: 'Owner fixed their list', requestId: REQUEST }, admin);
    expect(comms.setWorkspaceMail).toHaveBeenLastCalledWith(admin, COMPANY, false, 'Owner fixed their list', REQUEST);
  });
});
