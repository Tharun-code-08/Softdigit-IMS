import { BadRequestException } from '@nestjs/common';
import { DocumentEmailStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { EmailLogService } from './email-log.service';

jest.mock('../../common/utils/public-host', () => ({ assertPublicSmtpTarget: jest.fn().mockResolvedValue(undefined) }));

// B1.5: the email log lists only this company's mail, and the test email is logged.

const user = { id: 'u1', email: 'owner@acme.in', companyId: 'co-1' } as RequestUser;
const smtp = { host: 'smtp.acme.in', port: 587, secure: false, user: 'x', password: 'y' };

function setup(overrides: { sendWithSender?: jest.Mock; resolve?: jest.Mock } = {}) {
  const prisma = {
    documentEmailOutbox: { findMany: jest.fn().mockResolvedValue([{ id: 'd1' }]), count: jest.fn().mockResolvedValue(2) },
    emailDeliveryLog: { findMany: jest.fn().mockResolvedValue([{ id: 'n1' }]), create: jest.fn() },
  };
  const senders = { resolveTenantSender: overrides.resolve ?? jest.fn().mockResolvedValue({ mode: 'tenant_smtp', fromEmail: 'billing@acme.in', fromName: 'Acme', smtp }) };
  const mail = { sendWithSender: overrides.sendWithSender ?? jest.fn().mockResolvedValue(undefined) };
  return { svc: new EmailLogService(prisma as never, senders as never, mail as never), prisma, mail };
}

describe('EmailLogService', () => {
  it("lists the company's document and notification mail, with a failed count", async () => {
    const { svc, prisma } = setup();
    await expect(svc.list(user, { status: DocumentEmailStatus.FAILED, search: 'INV' })).resolves.toEqual({ documents: [{ id: 'd1' }], notifications: [{ id: 'n1' }], failedCount: 2, limit: 100 });
    const where = prisma.documentEmailOutbox.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ companyId: 'co-1', status: 'FAILED' });
    expect(where.OR).toHaveLength(2);
    expect(prisma.emailDeliveryLog.findMany.mock.calls[0][0].where.companyId).toBe('co-1');
  });

  it('sends a test from the primary sender to the admin and logs it', async () => {
    const { svc, prisma, mail } = setup();
    const result = await svc.sendTest(user);
    expect(result).toMatchObject({ ok: true, to: 'owner@acme.in', from: 'billing@acme.in' });
    expect(mail.sendWithSender).toHaveBeenCalledWith(expect.objectContaining({ fromEmail: 'billing@acme.in', smtp }), expect.objectContaining({ to: 'owner@acme.in' }));
    expect(prisma.emailDeliveryLog.create.mock.calls[0][0].data).toMatchObject({ companyId: 'co-1', templateId: 'email-test', recipient: 'owner@acme.in' });
  });

  it('explains a failure and logs nothing', async () => {
    const { svc, prisma } = setup({ sendWithSender: jest.fn().mockRejectedValue(new Error('535 auth failed')) });
    await expect(svc.sendTest(user)).rejects.toThrow('535 auth failed');
    expect(prisma.emailDeliveryLog.create).not.toHaveBeenCalled();
  });

  it('needs a company and a configured sender', async () => {
    await expect(setup().svc.list({ ...user, companyId: null })).rejects.toBeInstanceOf(BadRequestException);
    const noSender = setup({ resolve: jest.fn().mockRejectedValue(new BadRequestException('Configure and verify a sender email')) });
    await expect(noSender.svc.sendTest(user)).rejects.toThrow('Configure and verify a sender');
  });
});
