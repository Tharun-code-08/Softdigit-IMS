import { ConflictException, NotFoundException } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { addressRef, maskAddress, PlatformCommunicationsService, removalRule } from './platform-communications.service';

const admin = { id: 'a1', email: 'admin@softdigit.test' } as RequestUser;
const COMPANY = '11111111-2222-4333-8444-555555555555';

/** A transaction client whose idempotency table starts empty and remembers what is stored. */
function setup(suppression: { reason: string } | null = { reason: 'BOUNCE' }) {
  const keys = new Map<string, unknown>();
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    idempotencyKey: {
      findUnique: jest.fn(async ({ where }: { where: { key: string } }) => (keys.has(where.key) ? { result: keys.get(where.key), expiresAt: null } : null)),
      upsert: jest.fn(async ({ where, create }: { where: { key: string }; create: { result: unknown } }) => keys.set(where.key, create.result)),
    },
    emailSuppression: {
      findUnique: jest.fn().mockResolvedValue(suppression ? { email: 'ravi@example.com', reason: suppression.reason, createdAt: new Date('2026-11-01') } : null),
      delete: jest.fn().mockResolvedValue({}),
    },
  };
  const prisma = { $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const workspaceMail = { suspend: jest.fn().mockResolvedValue(true), suspendRelay: jest.fn().mockResolvedValue(true), resume: jest.fn().mockResolvedValue(true) };
  const audit = { logPlatformAction: jest.fn().mockResolvedValue(undefined) };
  const service = new PlatformCommunicationsService(prisma as never, workspaceMail as never, audit as never);
  return { service, tx, workspaceMail, audit };
}

describe('PlatformCommunicationsService', () => {
  it('masks addresses and refers to them by a hash on the audit trail', () => {
    expect(maskAddress('ravi@example.com')).toBe('r***@example.com');
    expect(addressRef('Ravi@Example.com ')).toBe(addressRef('ravi@example.com'));
    expect(addressRef('ravi@example.com')).not.toContain('ravi');
  });

  it('lets a bounce come off the list but never a spam complaint', () => {
    expect(removalRule('BOUNCE').removable).toBe(true);
    expect(removalRule('COMPLAINT').removable).toBe(false);
    expect(removalRule('OTHER').removable).toBe(false);
  });

  it('removes a bounced address once, audited without the address itself', async () => {
    const { service, tx, audit } = setup();
    const request = '22222222-3333-4444-8555-666666666666';
    await expect(service.removeSuppression(admin, ' Ravi@Example.com', 'Mailbox fixed', request)).resolves.toEqual({ removed: true, replayed: false });
    expect(tx.emailSuppression.delete).toHaveBeenCalledWith({ where: { email: 'ravi@example.com' } });
    const entry = audit.logPlatformAction.mock.calls[0][0];
    expect(entry).toMatchObject({ action: 'platform_email_suppression_remove', recordCode: 'r***@example.com', reason: 'Mailbox fixed' });
    expect(JSON.stringify(entry)).not.toContain('ravi@example.com');

    await expect(service.removeSuppression(admin, 'ravi@example.com', 'Mailbox fixed', request)).resolves.toEqual({ removed: true, replayed: true });
    expect(tx.emailSuppression.delete).toHaveBeenCalledTimes(1);
    expect(audit.logPlatformAction).toHaveBeenCalledTimes(1);
  });

  it('refuses to remove a complaint and says why', async () => {
    const { service, tx, audit } = setup({ reason: 'COMPLAINT' });
    await expect(service.removeSuppression(admin, 'ravi@example.com', 'Asked nicely', '33333333-3333-4444-8555-666666666666')).rejects.toBeInstanceOf(ConflictException);
    expect(tx.emailSuppression.delete).not.toHaveBeenCalled();
    expect(audit.logPlatformAction).not.toHaveBeenCalled();
  });

  it('pauses with a reason the owner sees that names SoftDigit, not the admin, and audits who did it', async () => {
    const { service, workspaceMail, audit } = setup();
    await service.setWorkspaceMail(admin, COMPANY, true, 'Reported for spam', '44444444-3333-4444-8555-666666666666');
    expect(workspaceMail.suspend).toHaveBeenCalledWith(COMPANY, 'Paused by SoftDigit: Reported for spam');
    expect(workspaceMail.suspend.mock.calls[0][1]).not.toContain(admin.email);
    expect(audit.logPlatformAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'platform_workspace_mail_pause', companyId: COMPANY, reason: 'Reported for spam', userId: admin.id }));
  });

  it('pauses the platform-address sending with the address, and tells the owner once', async () => {
    const { service, workspaceMail } = setup();
    await service.setWorkspaceMail(admin, COMPANY, true, 'Reported for spam', '66666666-3333-4444-8555-666666666666');
    expect(workspaceMail.suspendRelay).toHaveBeenCalledWith(COMPANY, 'Paused by SoftDigit: Reported for spam', false);
  });

  it('pauses a workspace that has no address of its own, through its platform-address sending', async () => {
    const { service, workspaceMail, audit } = setup();
    workspaceMail.suspend.mockResolvedValue(false);
    await service.setWorkspaceMail(admin, COMPANY, true, 'Bouncing', '77777777-3333-4444-8555-666666666666');
    expect(workspaceMail.suspendRelay).toHaveBeenCalledWith(COMPANY, 'Paused by SoftDigit: Bouncing', true);
    expect(audit.logPlatformAction).toHaveBeenCalled();
  });

  it('says so when both are already paused, and audits nothing', async () => {
    const { service, workspaceMail, audit } = setup();
    workspaceMail.suspend.mockResolvedValue(false);
    workspaceMail.suspendRelay.mockResolvedValue(false);
    await expect(service.setWorkspaceMail(admin, COMPANY, true, 'Again', '88888888-3333-4444-8555-666666666666')).rejects.toBeInstanceOf(NotFoundException);
    expect(audit.logPlatformAction).not.toHaveBeenCalled();
  });

  it('says so when there is nothing to resume, and audits nothing', async () => {
    const { service, workspaceMail, audit } = setup();
    workspaceMail.resume.mockResolvedValue(false);
    await expect(service.setWorkspaceMail(admin, COMPANY, false, 'Owner fixed it', '55555555-3333-4444-8555-666666666666')).rejects.toBeInstanceOf(NotFoundException);
    expect(audit.logPlatformAction).not.toHaveBeenCalled();
  });
});
