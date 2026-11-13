import { createServer, type AddressInfo, type Server } from 'net';
import * as nodemailer from 'nodemailer';
import { DEFAULT_EGRESS_LIMITS, EgressBlockedError, type EgressPolicy } from '@/common/net/safe-egress';
import {
  isMailAddress,
  parseMailAddress,
  parseSmtpUrl,
  SmtpError,
  smtpError,
  smtpSend,
  smtpTransportOptions,
  smtpUrl,
  smtpVerify,
  type SmtpAccess,
  type SmtpTransport,
  type SmtpTransportOptions,
} from './smtp-client';

const policy = (...hosts: string[]): EgressPolicy => ({ ...DEFAULT_EGRESS_LIMITS, allowedHosts: hosts });
const PUBLIC = [{ address: '93.184.216.34', family: 4 }];

/** A mailbox on smtp.example.com, and a transport that records what it was opened with and sent. */
function mailbox(server = 'smtp://smtp.example.com:587') {
  const order: string[] = [];
  const opened: SmtpTransportOptions[] = [];
  const mails: Record<string, unknown>[] = [];
  const transport: SmtpTransport & { fail?: unknown; info?: Record<string, unknown> } = {
    verify: jest.fn(async () => {
      if (transport.fail) throw transport.fail;
      return true;
    }),
    sendMail: jest.fn(async (mail: Record<string, unknown>) => {
      if (transport.fail) throw transport.fail;
      mails.push(mail);
      return transport.info ?? { messageId: '<m1@smtp.example.com>', accepted: mail.to as string[], rejected: [] };
    }),
    close: jest.fn(),
  };
  const access: SmtpAccess = {
    server: parseSmtpUrl(server),
    from: { name: 'Acme Billing', address: 'billing@example.com' },
    credentials: jest.fn(async () => {
      order.push('reveal');
      return { user: 'billing@example.com', pass: 'app-pass-1234' };
    }),
  };
  const deps = {
    resolve: jest.fn(async () => {
      order.push('dns');
      return PUBLIC;
    }),
    createTransport: (options: SmtpTransportOptions) => {
      order.push('connect');
      opened.push(options);
      return transport;
    },
  };
  return { access, deps, transport, opened, mails, order };
}

describe('a mail server address', () => {
  it('is smtp:// (STARTTLS) or smtps:// (TLS), on a mail port, and nothing else', () => {
    expect(parseSmtpUrl('smtp://SMTP.Example.com')).toEqual({ host: 'smtp.example.com', port: 587, secure: false });
    expect(parseSmtpUrl('smtps://smtp.example.com/')).toEqual({ host: 'smtp.example.com', port: 465, secure: true });
    expect(parseSmtpUrl(' smtp://mail.example.co.in:2525 ')).toEqual({ host: 'mail.example.co.in', port: 2525, secure: false });
    expect(smtpUrl(parseSmtpUrl('smtps://smtp.example.com'))).toBe('smtps://smtp.example.com:465');
    for (const bad of [
      'https://smtp.example.com',
      'smtp.example.com:587',
      'smtp://user:pass@smtp.example.com',
      'smtp://smtp.example.com/inbox',
      'smtp://smtp.example.com?tls=0',
      'smtp://smtp.example.com:8025',
      'smtp://localhost',
      'smtp://127.0.0.1',
      'smtp://[::1]:587',
      'smtp://smtp_example.com',
      '',
      null,
    ]) {
      expect(() => parseSmtpUrl(bad)).toThrow();
    }
  });
});

describe('a mail address', () => {
  it('is one mailbox, alone or with a name', () => {
    expect(parseMailAddress('billing@example.com')).toEqual({ address: 'billing@example.com' });
    expect(parseMailAddress(' Acme Billing <billing@example.com> ')).toEqual({ name: 'Acme Billing', address: 'billing@example.com' });
    expect(parseMailAddress('"Acme, Billing" <billing@example.com>')).toEqual({ name: 'Acme, Billing', address: 'billing@example.com' });
    for (const bad of ['billing', 'a@b', 'a b@example.com', 'x@example.com, y@example.com', 'Acme <billing@example.com>\r\nBcc: x@evil.test', '<>', 42]) {
      expect(parseMailAddress(bad)).toBeNull();
    }
    expect(isMailAddress('{{customer.email}}')).toBe(false);
    expect(isMailAddress(`${'a'.repeat(65)}@example.com`)).toBe(false);
  });
});

describe('reaching a mail server', () => {
  it('checks the allowlist, then that the address is public, and only then reveals the password; the connection is pinned to the checked address', async () => {
    const m = mailbox();
    await smtpVerify(m.access, { policy: policy('smtp.example.com'), deps: m.deps, purpose: 'connection test mail' });
    expect(m.order).toEqual(['dns', 'reveal', 'connect']);
    expect(m.access.credentials).toHaveBeenCalledWith('connection test mail');
    expect(m.opened[0]).toMatchObject({ address: '93.184.216.34', servername: 'smtp.example.com', port: 587, secure: false, user: 'billing@example.com', pass: 'app-pass-1234' });
    expect(m.transport.verify).toHaveBeenCalledTimes(1);
    expect(m.transport.sendMail).not.toHaveBeenCalled();
    expect(m.transport.close).toHaveBeenCalledTimes(1);
  });

  it('prefers an IPv4 address of the server', async () => {
    const m = mailbox();
    m.deps.resolve.mockResolvedValueOnce([{ address: '2606:2800:220:1::1', family: 6 }, ...PUBLIC]);
    await smtpVerify(m.access, { policy: policy('smtp.example.com'), deps: m.deps, purpose: 'p' });
    expect(m.opened[0].address).toBe('93.184.216.34');
  });

  it('refuses a host off the allowlist, or one at a private address, before any secret', async () => {
    const off = mailbox();
    await expect(smtpVerify(off.access, { policy: policy('mail.other.test'), deps: off.deps, purpose: 'p' })).rejects.toThrow(EgressBlockedError);
    expect(off.order).toEqual([]);

    const internal = mailbox();
    internal.deps.resolve.mockResolvedValueOnce([{ address: '10.0.0.25', family: 4 }]);
    await expect(smtpVerify(internal.access, { policy: policy('smtp.example.com'), deps: internal.deps, purpose: 'p' })).rejects.toThrow('Mail server host smtp.example.com resolves to a non-public address');
    expect(internal.access.credentials).not.toHaveBeenCalled();
    expect(internal.opened).toEqual([]);

    // A host that does not exist is said as a mail server's, not a webhook's.
    const typo = mailbox();
    typo.deps.resolve.mockRejectedValueOnce(new Error('getaddrinfo ENOTFOUND smtp.example.com'));
    await expect(smtpVerify(typo.access, { policy: policy('smtp.example.com'), deps: typo.deps, purpose: 'p' })).rejects.toThrow('Mail server host smtp.example.com did not resolve: getaddrinfo ENOTFOUND smtp.example.com');
    expect(typo.access.credentials).not.toHaveBeenCalled();
  });

  it('reports a missing password without connecting', async () => {
    const m = mailbox();
    (m.access.credentials as jest.Mock).mockRejectedValueOnce(new Error('No secret named SMTP_PASSWORD'));
    await expect(smtpVerify(m.access, { policy: policy('smtp.example.com'), deps: m.deps, purpose: 'p' })).rejects.toMatchObject({
      name: 'SmtpError',
      message: 'password: No secret named SMTP_PASSWORD',
      retryable: false,
    });
    expect(m.opened).toEqual([]);
  });

  it('gives nodemailer TLS always: STARTTLS required on smtp://, TLS from the start on smtps://, the certificate checked against the name', () => {
    const o = { address: '93.184.216.34', servername: 'smtp.example.com', user: 'u', pass: 'p', timeoutMs: 15_000 };
    expect(smtpTransportOptions({ ...o, port: 587, secure: false })).toMatchObject({
      host: '93.184.216.34',
      port: 587,
      secure: false,
      requireTLS: true,
      servername: 'smtp.example.com',
      tls: { servername: 'smtp.example.com', minVersion: 'TLSv1.2' },
      auth: { user: 'u', pass: 'p' },
      connectionTimeout: 15_000,
      socketTimeout: 15_000,
    });
    expect(smtpTransportOptions({ ...o, port: 465, secure: true })).toMatchObject({ secure: true, requireTLS: false });
    // Nothing turns the certificate check off.
    expect(JSON.stringify(smtpTransportOptions({ ...o, port: 587, secure: false }))).not.toMatch(/rejectUnauthorized|ignoreTLS|opportunisticTLS/);
  });
});

describe('sending mail', () => {
  it('sends plain text from the mailbox, marked as machine-generated, and reads nothing from files or URLs', async () => {
    const m = mailbox('smtps://smtp.example.com');
    const sent = await smtpSend(
      { ...m.access, replyTo: { address: 'accounts@example.com' } },
      { to: ['owner@example.com', 'accounts@example.com'], subject: 'Invoice INV-7 is overdue', text: 'Balance 41.50', headers: { 'X-Correlation-Id': 'c-1' } },
      { policy: policy('smtp.example.com'), deps: m.deps, purpose: 'smtp.send' },
    );
    expect(sent).toEqual({ messageId: '<m1@smtp.example.com>', accepted: 2, rejected: [] });
    expect(m.opened[0]).toMatchObject({ port: 465, secure: true });
    expect(m.mails).toEqual([
      {
        from: { name: 'Acme Billing', address: 'billing@example.com' },
        replyTo: { address: 'accounts@example.com' },
        to: ['owner@example.com', 'accounts@example.com'],
        subject: 'Invoice INV-7 is overdue',
        text: 'Balance 41.50',
        headers: { 'Auto-Submitted': 'auto-generated', 'X-Correlation-Id': 'c-1' },
        disableFileAccess: true,
        disableUrlAccess: true,
      },
    ]);
    expect(m.transport.close).toHaveBeenCalledTimes(1);
  });

  it('names the recipients the server refused', async () => {
    const m = mailbox();
    m.transport.info = { messageId: '<m2@x>', accepted: ['owner@example.com'], rejected: ['gone@example.com'] };
    const sent = await smtpSend(m.access, { to: ['owner@example.com', 'gone@example.com'], subject: 's', text: 't' }, { policy: policy('smtp.example.com'), deps: m.deps, purpose: 'p' });
    expect(sent).toMatchObject({ accepted: 1, rejected: ['gone@example.com'] });
  });

  it("classifies a failure as the server's reply says: 4yz and network trouble may pass, 5yz, a refused sign-in or TLS needs a person", async () => {
    const failing = async (fail: unknown) => {
      const m = mailbox();
      m.transport.fail = fail;
      return smtpSend(m.access, { to: ['owner@example.com'], subject: 's', text: 't' }, { policy: policy('smtp.example.com'), deps: m.deps, purpose: 'p' }).catch((err) => err as SmtpError);
    };
    const error = (message: string, extra: Record<string, unknown>) => Object.assign(new Error(message), extra);

    expect(await failing(error('Invalid login', { code: 'EAUTH', responseCode: 535, response: '535-5.7.8 Username and Password not accepted.\n535 5.7.8 Learn more' }))).toMatchObject({
      name: 'SmtpError',
      message: 'sign-in refused: 535-5.7.8 Username and Password not accepted. 535 5.7.8 Learn more',
      retryable: false,
      responseCode: 535,
    });
    expect(await failing(error('Temporary authentication failure', { code: 'EAUTH', responseCode: 454, response: '454 4.7.0 Temporary authentication failure' }))).toMatchObject({ retryable: true, responseCode: 454 });
    expect(await failing(error('Mailbox busy', { code: 'EENVELOPE', responseCode: 450, response: '450 4.2.1 Mailbox busy' }))).toMatchObject({ retryable: true });
    expect(await failing(error('No such user', { code: 'EENVELOPE', responseCode: 550, response: '550 5.1.1 No such user here' }))).toMatchObject({ retryable: false, message: '550 5.1.1 No such user here' });
    expect(await failing(error('STARTTLS is required but the server does not offer it', { code: 'ETLS' }))).toMatchObject({
      retryable: false,
      message: 'TLS failed: STARTTLS is required but the server does not offer it',
    });
    expect(await failing(error('Connection timeout', { code: 'ETIMEDOUT' }))).toMatchObject({ retryable: true });
    expect(await failing(error('read ECONNRESET', { code: 'ECONNRESET' }))).toMatchObject({ retryable: true });
    expect(await failing(error('something else', {}))).toMatchObject({ retryable: false });
    expect(smtpError(new SmtpError('kept', true)).message).toBe('kept');
  });
});

/**
 * A mail server that never offers STARTTLS: it greets, lists its extensions (AUTH among them), and
 * records every command. What nodemailer itself does with the options the hub gives it.
 */
function plaintextServer(): Promise<{ server: Server; port: number; commands: string[] }> {
  const commands: string[] = [];
  const server = createServer((socket) => {
    socket.write('220 plain.example.com ESMTP\r\n');
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        commands.push(line.split(' ')[0].toUpperCase());
        if (/^EHLO/i.test(line)) socket.write('250-plain.example.com\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 1000000\r\n');
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('502 not implemented\r\n');
      }
    });
    socket.on('error', () => undefined);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port, commands })));
}

describe('nodemailer with the hub\'s options', () => {
  it('never signs in on a server that does not offer STARTTLS: the password is not sent in the clear', async () => {
    const plain = await plaintextServer();
    try {
      const m = mailbox();
      // The hub's own options, with only the destination swapped for the local server.
      const createTransport = (o: SmtpTransportOptions) => nodemailer.createTransport({ ...smtpTransportOptions({ ...o, timeoutMs: 3000 }), host: '127.0.0.1', port: plain.port } as never) as unknown as SmtpTransport;
      const failed = await smtpVerify(m.access, { policy: policy('smtp.example.com'), deps: { resolve: m.deps.resolve, createTransport }, purpose: 'p' }).then(
        () => null,
        (err: unknown) => err as SmtpError,
      );
      expect(failed).toBeInstanceOf(SmtpError);
      expect(failed?.retryable).toBe(false);
      expect(failed?.message).toMatch(/TLS/i);
      expect(plain.commands).toContain('EHLO');
      expect(plain.commands).not.toContain('AUTH');
    } finally {
      await new Promise((resolve) => plain.server.close(resolve));
    }
  });
});
