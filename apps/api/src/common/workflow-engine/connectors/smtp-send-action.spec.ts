import { parseSmtpUrl, type SmtpAccess, type SmtpTransport, type SmtpTransportOptions } from '@/common/integrations/smtp/smtp-client';
import type { ConnectionTarget } from '@/modules/integrations/connections.service';
import { policyFor, runConnector } from './connector-test-kit';
import { SmtpSendAction } from './smtp-send-action';

const PARAMS = { connection: 'mail', to: 'accounts@example.com, owner@example.com', subject: 'Invoice {{invoice.number}} is overdue', text: 'Balance {{invoice.balance}} for {{customer.name}} ({{workflow.key}}).' };

/** The company's SMTP connection "mail", a REST one "erp", and a transport that records what it sends. */
function setup(overrides: Partial<{ fail: unknown; info: Record<string, unknown>; fields: () => Promise<Record<string, unknown>> }> = {}) {
  const mails: Record<string, unknown>[] = [];
  const opened: SmtpTransportOptions[] = [];
  const credentials = jest.fn(async () => ({ user: 'billing@example.com', pass: 'app-pass-1234' }));
  const smtp: SmtpAccess = { server: parseSmtpUrl('smtp://smtp.example.com'), from: { name: 'Acme Billing', address: 'billing@example.com' }, credentials };
  const connections = jest.fn(async (name: string): Promise<ConnectionTarget | null> => {
    if (name === 'mail') return { id: 'c-mail', kind: 'SMTP', baseUrl: 'smtp://smtp.example.com:587', headers: {}, smtp };
    if (name === 'erp') return { id: 'c-erp', kind: 'REST', baseUrl: 'https://erp.example.com', headers: {} };
    return null;
  });
  const transport: SmtpTransport = {
    verify: jest.fn(),
    sendMail: jest.fn(async (mail: Record<string, unknown>) => {
      if (overrides.fail) throw overrides.fail;
      mails.push(mail);
      return overrides.info ?? { messageId: '<m1@smtp.example.com>', accepted: mail.to as string[], rejected: [] };
    }),
    close: jest.fn(),
  };
  const fields = jest.fn(overrides.fields ?? (async () => ({ 'invoice.number': 'INV-7', 'invoice.balance': 41.5, 'customer.name': 'Asha Traders' })));
  const action = new SmtpSendAction({
    connections,
    fields: fields as never,
    policy: policyFor('smtp.example.com'),
    smtp: () => ({
      resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      createTransport: (options) => {
        opened.push(options);
        return transport;
      },
    }),
  });
  return { action, mails, opened, credentials, connections, fields, transport };
}

describe('smtp.send', () => {
  it("sends the message through the company's mail server, its subject and text filled in for the run", async () => {
    const s = setup();
    const res = await runConnector(s.action, PARAMS, { correlationId: 'c-1', workflowKey: 'invoice-dunning', invoiceId: 'inv-1' });
    expect(res).toEqual({ performed: true, detail: 'smtp: sent to 2 recipients', providerRef: '<m1@smtp.example.com>' });
    expect(s.mails).toEqual([
      expect.objectContaining({
        from: { name: 'Acme Billing', address: 'billing@example.com' },
        to: ['accounts@example.com', 'owner@example.com'],
        subject: 'Invoice INV-7 is overdue',
        text: 'Balance 41.5 for Asha Traders (invoice-dunning).',
        headers: { 'Auto-Submitted': 'auto-generated', 'X-Correlation-Id': 'c-1' },
      }),
    ]);
    // Only what the message names is read, for this run.
    expect(s.fields).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: 'inv-1' }), new Set(['invoice', 'customer']));
    expect(s.opened[0]).toMatchObject({ address: '93.184.216.34', servername: 'smtp.example.com', port: 587, secure: false });
    expect(s.credentials).toHaveBeenCalledWith(expect.stringContaining('smtp.send for workflow v1 node node-1'));
  });

  it("keeps a field's value out of the headers: a line break in it does not add one", async () => {
    const s = setup({ fields: async () => ({ 'customer.name': 'Asha\r\nBcc: x@evil.test' }) });
    await runConnector(s.action, { ...PARAMS, subject: 'Overdue: {{customer.name}}', text: '{{customer.name}}' });
    expect(s.mails[0].subject).toBe('Overdue: Asha Bcc: x@evil.test');
    // A field with no value leaves its place empty.
    const empty = setup({ fields: async () => ({}) });
    await runConnector(empty.action, { ...PARAMS, subject: '{{invoice.number}}', text: 'Balance {{invoice.balance}}.' });
    expect(empty.mails[0]).toMatchObject({ subject: '(no subject)', text: 'Balance .' });
  });

  it('needs an SMTP connection of the company, and real addresses', async () => {
    const s = setup();
    expect(await runConnector(s.action, { ...PARAMS, connection: 'gone' })).toEqual({ performed: false, detail: 'smtp: no connection named gone', retryable: false });
    expect(await runConnector(s.action, { ...PARAMS, connection: 'erp' })).toEqual({ performed: false, detail: 'smtp: erp is a REST connection, not a mail server', retryable: false });
    expect(await runConnector(s.action, { ...PARAMS, to: '{{customer.email}}' })).toMatchObject({ performed: false, retryable: false, detail: expect.stringMatching(/^smtp: to: 1 to 10 email addresses/) });
    expect(await runConnector(s.action, { ...PARAMS, text: 'Amount {{invoice.amount}}' })).toMatchObject({ performed: false, retryable: false, detail: expect.stringContaining('no field "invoice.amount"') });
    expect(s.mails).toEqual([]);
    expect(s.credentials).not.toHaveBeenCalled();
    // The contract refuses what a saved workflow would be refused for.
    await expect(runConnector(s.action, { connection: 'mail', to: 'a@example.com', subject: 's' })).rejects.toThrow(/needs "text"/);
    await expect(runConnector(s.action, { ...PARAMS, html: '<b>x</b>' })).rejects.toThrow(/no parameter "html"/);
  });

  it('sends nothing when the fields cannot be read, and retries later', async () => {
    const s = setup({
      fields: async () => {
        throw new Error('connection reset');
      },
    });
    expect(await runConnector(s.action, PARAMS)).toEqual({ performed: false, detail: 'smtp: could not read the fields for its message', retryable: true });
    expect(s.mails).toEqual([]);
  });

  it("reports the server's refusals: a busy server is retried, a refused sign-in or recipient is not", async () => {
    const failing = (fail: unknown) => runConnector(setup({ fail }).action, PARAMS);
    expect(await failing(Object.assign(new Error('busy'), { code: 'EENVELOPE', responseCode: 451, response: '451 4.3.0 Try again later' }))).toEqual({
      performed: false,
      detail: 'smtp: 451 4.3.0 Try again later',
      retryable: true,
    });
    expect(await failing(Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535, response: '535 5.7.8 Bad credentials' }))).toEqual({
      performed: false,
      detail: 'smtp: sign-in refused: 535 5.7.8 Bad credentials',
      retryable: false,
    });
    expect(await failing(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }))).toMatchObject({ retryable: true });
    // Some recipients taken, some refused: said as it is, and not retried (the others have it).
    const partial = setup({ info: { messageId: '<m2@x>', accepted: ['accounts@example.com'], rejected: ['owner@example.com'] } });
    expect(await runConnector(partial.action, PARAMS)).toEqual({ performed: false, detail: 'smtp: sent to 1 of 2 recipients: the server refused owner@example.com', retryable: false });
  });

  it('is blocked, for good, when the mail server is off the egress allowlist', async () => {
    const s = setup();
    const action = new SmtpSendAction({ connections: s.connections, policy: policyFor('mail.other.test'), smtp: () => ({ resolve: async () => [{ address: '93.184.216.34', family: 4 }] }) });
    expect(await runConnector(action, { ...PARAMS, subject: 's', text: 't' })).toEqual({
      performed: false,
      detail: 'smtp: blocked: Mail server host smtp.example.com is not on the egress allowlist',
      retryable: false,
    });
    expect(s.credentials).not.toHaveBeenCalled();
  });
});
