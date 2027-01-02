import { RoleName } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { MailRefusedError } from '../../common/mail/mail-failure';
import type { RequestUser } from '../../common/types/request-user';
import { savedKeys } from '../../common/utils/saves';
import { UsersService } from './users.service';

const owner = {
  id: 'owner-1', email: 'owner@example.com', role: RoleName.OWNER, shopId: 'shop-1', companyId: 'co-1', tenantShopIds: ['shop-1'], permissions: ['user:manage'],
} as unknown as RequestUser;
const dto = { email: 'Ravi@Example.com', roleId: RoleName.SALES, shopId: 'shop-1' };

type Row = { id: string; email: string; createdAt: Date; consumedAt: Date | null };
type Kept = { key: string; result: Record<string, unknown>; expiresAt: Date | null };

/** The two tables an invitation is kept in, and a mail service that does what a test says. */
function setup({ mailOn = true, othersOpen = 0 } = {}) {
  const rows: Row[] = [];
  const keys = new Map<string, Kept>();
  let seconds = 0;
  const tx = {
    $executeRaw: jest.fn(),
    idempotencyKey: {
      findUnique: async ({ where }: { where: { key: string } }) => keys.get(where.key) ?? null,
      upsert: async ({ create, update }: { create: Kept; update: Partial<Kept> }) => void keys.set(create.key, { ...create, ...keys.get(create.key), ...update }),
      deleteMany: async ({ where }: { where: { key: string } }) => void keys.delete(where.key),
    },
    userInvitation: {
      create: async ({ data }: { data: { email: string } }) => {
        const row: Row = { id: `inv-${rows.length + 1}`, email: data.email, createdAt: new Date(Date.now() + (seconds += 1) * 1000), consumedAt: null };
        rows.push(row);
        return row;
      },
      updateMany: async ({ where, data }: { where: { id?: string; email?: string; createdAt?: { lt: Date } }; data: { consumedAt: Date } }) => {
        const hit = rows.filter((row) => !row.consumedAt && (!where.id || row.id === where.id) && (!where.email || row.email === where.email) && (!where.createdAt || row.createdAt < where.createdAt.lt));
        hit.forEach((row) => { row.consumedAt = data.consumedAt; });
        return { count: hit.length };
      },
    },
  };
  const sales = { id: 'role-sales', name: RoleName.SALES, permissions: ['quote:read'] };
  const prisma = {
    ...tx,
    userInvitation: { ...tx.userInvitation, count: jest.fn().mockResolvedValue(othersOpen) },
    $transaction: async (work: (t: unknown) => unknown) => work(tx),
    user: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue({ name: 'Asha', email: owner.email }) },
    role: { findFirst: async () => sales, findUnique: async () => sales, findUniqueOrThrow: async () => sales },
    shop: { findUnique: async () => ({ shopName: 'Main', companyId: 'co-1', company: { companyName: 'Asha Traders' } }) },
    company: { findUnique: async () => ({ companyName: 'Asha Traders' }) },
    systemSetting: { findUnique: async () => null },
  };
  const mail = { sendTenantMailOrPlatform: jest.fn().mockResolvedValue(undefined), sendPlatformMail: jest.fn() };
  const templates = { prepareTemplateForShop: jest.fn().mockResolvedValue(mailOn ? { enabled: true, subject: 's', text: 't', html: 'h' } : { enabled: false }) };
  const audit = { logTenant: jest.fn() };
  const subscriptions = { resolveCompanyIdForUser: jest.fn().mockResolvedValue('co-1'), assertUserLimit: jest.fn() };
  const service = new UsersService(
    prisma as never, { get: () => undefined } as never, audit as never, mail as never, subscriptions as never, templates as never, {} as never,
    new HrOffice({ isEnabled: async () => false } as never),
  );
  /** What the look-up of a save finds under a key. */
  const saved = (key: string) => savedKeys(owner, key).map(({ stored }) => keys.get(stored)?.result.id).find((id) => id !== undefined);
  const open = () => rows.filter((row) => !row.consumedAt).map(({ id }) => id);
  return { service, mail, audit, prisma, subscriptions, keys, saved, open, send: (key?: string, more: object = {}) => service.invite(owner, { ...dto, ...more }, key) };
}

describe('sending an invitation once', () => {
  it('answers a repeat with the same key without another mail, also when it would be refused by now', async () => {
    const { send, mail, prisma, audit, saved } = setup();
    const first = await send('k1');
    expect(first).toEqual({ ok: true, id: 'inv-1', email: 'ravi@example.com', expiresAt: expect.any(Date) });
    // The person has come meanwhile.
    prisma.user.findFirst.mockResolvedValue({ id: 'u-9', memberships: [{ status: 'ACTIVE', role: { name: RoleName.SALES } }] });
    expect(await send('k1')).toEqual(first);
    expect(mail.sendTenantMailOrPlatform).toHaveBeenCalledTimes(1);
    expect(audit.logTenant).toHaveBeenCalledTimes(1);
    expect(saved('k1')).toBe('inv-1');
  });

  it('refuses a key that was used for other contents', async () => {
    const { send, mail } = setup();
    await send('k1');
    await expect(send('k1', { email: 'somebody@example.com' })).rejects.toThrow('already used for a different');
    await expect(send('k1', { roleId: RoleName.ADMIN })).rejects.toThrow('already used for a different');
    expect(mail.sendTenantMailOrPlatform).toHaveBeenCalledTimes(1);
  });

  it('without a key, or with a new one, sends again, and only the newest link works', async () => {
    const { send, mail, open } = setup();
    await send();
    await send();
    await send('k2');
    expect(mail.sendTenantMailOrPlatform).toHaveBeenCalledTimes(3);
    expect(open()).toEqual(['inv-3']);
  });

  it('does not call an invitation saved while its mail is on the way, and sends no second one', async () => {
    const { send, mail, saved, open } = setup();
    let gone = () => undefined as void;
    mail.sendTenantMailOrPlatform.mockImplementation(() => new Promise<void>((resolve) => { gone = resolve; }));
    const first = send('k1');
    await new Promise(setImmediate);
    expect(mail.sendTenantMailOrPlatform).toHaveBeenCalledTimes(1);
    expect(saved('k1')).toBeUndefined();
    await expect(send('k1')).rejects.toMatchObject({ status: 409, response: { code: 'SAVE_IN_PROGRESS' } });
    gone();
    expect((await first).id).toBe('inv-1');
    expect(saved('k1')).toBe('inv-1');
    expect(open()).toEqual(['inv-1']);
  });

  it('takes the key again after a send that was cut off', async () => {
    const { send, keys, mail, open } = setup();
    await send('k1');
    const [stored] = keys.values();
    const { fingerprint } = stored.result;
    stored.result = { fingerprint, sendingSince: new Date(Date.now() - 5 * 60_000).toISOString() };
    await expect(send('k1')).rejects.toMatchObject({ response: { code: 'SAVE_IN_PROGRESS' } });
    stored.result = { fingerprint, sendingSince: new Date(Date.now() - 7 * 60_000).toISOString() };
    expect((await send('k1')).id).toBe('inv-2');
    expect(mail.sendTenantMailOrPlatform).toHaveBeenCalledTimes(2);
    expect(open()).toEqual(['inv-2']);
  });

  describe('when the mail does not go', () => {
    it('leaves everything as it was: an older link works, the new one does not, and the key can be sent again', async () => {
      const { send, mail, saved, open, audit } = setup();
      await send('k1');
      mail.sendTenantMailOrPlatform.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.1:587'));
      await expect(send('k2', { roleId: RoleName.VIEWER })).rejects.toMatchObject({
        status: 400, response: { code: 'MAIL_NOT_SENT', message: 'The invitation could not be sent by email. Try again later.' },
      });
      expect(open()).toEqual(['inv-1']);
      expect(saved('k2')).toBeUndefined();
      expect(audit.logTenant).toHaveBeenCalledTimes(1);
      expect((await send('k2', { roleId: RoleName.VIEWER })).id).toBe('inv-3');
      expect(open()).toEqual(['inv-3']);
    });

    it('tells a reason that will not pass by itself', async () => {
      const { send, mail } = setup();
      mail.sendTenantMailOrPlatform.mockRejectedValue(new MailRefusedError('PAUSED', 'Sending is paused for this workspace.'));
      await expect(send('k1')).rejects.toMatchObject({ status: 400, response: { code: 'MAIL_NOT_SENT', message: 'Sending is paused for this workspace.' } });
    });
  });

  it('refuses before anything is kept when the company has switched this mail off', async () => {
    const { send, mail, open, keys } = setup({ mailOn: false });
    await expect(send('k1')).rejects.toMatchObject({ status: 400, message: 'User invitation emails are disabled in settings.' });
    expect(open()).toEqual([]);
    expect(keys.size).toBe(0);
    expect(mail.sendTenantMailOrPlatform).not.toHaveBeenCalled();
  });

  it('keeps 50 open at most, not counting the one for the same address', async () => {
    const full = setup({ othersOpen: 50 });
    await expect(full.send('k1')).rejects.toMatchObject({ status: 409, response: { code: 'TOO_MANY_INVITATIONS' } });
    expect(full.prisma.userInvitation.count).toHaveBeenCalledWith({
      where: { isHr: false, consumedAt: null, expiresAt: { gt: expect.any(Date) }, shop: { companyId: 'co-1' }, email: { not: 'ravi@example.com' } },
    });
    await expect(setup({ othersOpen: 49 }).send('k1')).resolves.toMatchObject({ ok: true });
  });
});
