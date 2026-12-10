import { EmailCustomerSender } from './email-customer-sender';
import { CustomerSendRequest } from './customer-message-sender';

const request = (over: Partial<CustomerSendRequest> = {}): CustomerSendRequest => ({
  companyId: 'co',
  customerId: 'cust',
  channel: 'EMAIL',
  tone: 'reminder',
  invoiceNumber: 'INV-7',
  balanceDue: 8400,
  address: 'buyer@acme.test',
  ...over,
});

const resolvedSender = {
  mode: 'tenant_smtp',
  senderId: 's1',
  fromEmail: 'billing@tenant.test',
  fromName: 'Tenant Billing',
  replyTo: 'billing@tenant.test',
  smtp: { host: 'smtp.tenant.test', port: 587, secure: false, user: 'u', password: 'p' },
};

function makeSender(opts: { resolve?: jest.Mock; sendWithSender?: jest.Mock } = {}) {
  const senders = { resolveBusinessSender: opts.resolve ?? jest.fn().mockResolvedValue(resolvedSender) };
  const mail = { sendWithSender: opts.sendWithSender ?? jest.fn().mockResolvedValue({ messageId: '<abc@tenant>' }) };
  return { sender: new EmailCustomerSender(senders as never, mail as never), senders, mail };
}

describe('EmailCustomerSender', () => {
  it('does not send for non-Email channels', async () => {
    const { sender, mail } = makeSender();
    const res = await sender.send(request({ channel: 'WHATSAPP' }));
    expect(res.sent).toBe(false);
    expect(mail.sendWithSender).not.toHaveBeenCalled();
  });

  it('does not send when the customer has no email address', async () => {
    const { sender } = makeSender();
    const res = await sender.send(request({ address: undefined }));
    expect(res.sent).toBe(false);
    expect(res.detail).toMatch(/no opted-in email/);
  });

  it('degrades to ledger-only when no verified primary sender is configured', async () => {
    const resolve = jest.fn().mockRejectedValue(new Error('Configure and verify a sender email'));
    const { sender, mail } = makeSender({ resolve });
    const res = await sender.send(request());
    expect(res.sent).toBe(false);
    expect(res.detail).toMatch(/Configure and verify/);
    expect(mail.sendWithSender).not.toHaveBeenCalled();
  });

  it('sends as the business from the platform address when the workspace has no sender of its own', async () => {
    const relay = { mode: 'platform_relay', companyId: 'co', fromName: 'Ramraj Cotton', replyTo: 'shop@ramraj.test', dailyCap: 25 };
    const sendWithSender = jest.fn().mockResolvedValue({ messageId: '<r@ses>' });
    const { sender } = makeSender({ resolve: jest.fn().mockResolvedValue(relay), sendWithSender });
    const res = await sender.send(request());
    expect(res).toMatchObject({ sent: true, providerMessageId: '<r@ses>' });
    expect(res.detail).toMatch(/SoftdigitIMS address/);
    expect(sendWithSender.mock.calls[0][0]).toBe(relay);
    expect(sendWithSender.mock.calls[0][1].fromName).toBe('Ramraj Cotton');
  });

  it('degrades to not-sent when the workspace may not send (paused, daily limit)', async () => {
    const sendWithSender = jest.fn().mockRejectedValue(new Error("Your workspace has reached today's limit of 25 emails"));
    const { sender } = makeSender({ sendWithSender });
    const res = await sender.send(request());
    expect(res.sent).toBe(false);
    expect(res.detail).toMatch(/today's limit/);
  });

  it("sends from the tenant's sender and returns the message id", async () => {
    const sendWithSender = jest.fn().mockResolvedValue({ messageId: '<xyz@tenant>' });
    const { sender } = makeSender({ sendWithSender });
    const res = await sender.send(request({ tone: 'final' }));
    expect(res.sent).toBe(true);
    expect(res.providerMessageId).toBe('<xyz@tenant>');
    const [from, arg] = sendWithSender.mock.calls[0];
    expect(arg.to).toBe('buyer@acme.test');
    expect(from.fromEmail).toBe('billing@tenant.test');
    expect(arg.subject).toMatch(/INV-7/);
    expect(arg.subject).toMatch(/Final payment notice/);
  });

  it('degrades to not-sent (never throws) on an SMTP error', async () => {
    const sendWithSender = jest.fn().mockRejectedValue(new Error('535 auth failed'));
    const { sender } = makeSender({ sendWithSender });
    const res = await sender.send(request());
    expect(res.sent).toBe(false);
    expect(res.detail).toMatch(/email send failed/);
  });
});
