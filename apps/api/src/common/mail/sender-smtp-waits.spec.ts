import { ConfigService } from '@nestjs/config';
import { EmailSenderStatus } from '@prisma/client';
import { createServer, type AddressInfo, type Server, type Socket } from 'net';
import * as nodemailer from 'nodemailer';
import { CLAIM_TTL_MS } from '../../modules/document-email/document-email.constants';
import * as limits from '../../modules/email-senders/email-sender.constants';
import { EmailSenderService } from '../../modules/email-senders/email-sender.service';
import * as egress from '../net/safe-egress';
import type { RequestUser } from '../types/request-user';
import * as publicHost from '../utils/public-host';
import { describeMailFailure } from './mail-failure';
import { MailService } from './mail.service';

const MAIL = { to: 'customer@example.com', subject: 'Invoice', text: 'Invoice', html: '<p>Invoice</p>' };
const config = { get: () => undefined } as unknown as ConfigService;

/** The step at which a server stops answering. It keeps the connection open. */
type Stop = 'greeting' | 'EHLO' | 'TLS handshake' | 'message' | 'never';

/** As much of a mail server as nodemailer needs to hand over a message. `got` is what it was sent, step by step. */
function mailServer(stop: Stop, got: string[], endless = false): Server {
  const answers: Record<string, string> = { EHLO: stop === 'TLS handshake' ? '250-ready\r\n250 STARTTLS' : '250 ready', STARTTLS: '220 go on', DATA: '354 go on' };
  return createServer((socket: Socket) => {
    const say = (line: string) => socket.write(`${line}\r\n`);
    const hear = (step: string) => {
      got.push(step);
      if (step !== stop) say(answers[step] ?? '250 ok');
      else if (endless) {
        // One more line, again and again: an answer without an end.
        const more = setInterval(() => say('250-more'), 50);
        socket.on('close', () => clearInterval(more));
      }
    };
    let next: 'command' | 'TLS handshake' | 'message' = 'command';
    let end = '';
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      if (stop === 'greeting' || got.at(-1) === stop) return;
      if (next === 'TLS handshake') return hear(next);
      if (next === 'message') {
        end = (end + chunk.toString('latin1')).slice(-5);
        if (end === '\r\n.\r\n') hear(next);
        return;
      }
      for (const line of chunk.toString('latin1').split('\r\n').filter(Boolean)) {
        const command = line.split(' ')[0];
        if (command === 'STARTTLS') next = 'TLS handshake';
        if (command === 'DATA') next = 'message';
        hear(command);
      }
    });
    if (stop !== 'greeting') say('220 ready');
  });
}

describe("How long a send waits for a workspace's own mail server", () => {
  const servers: Server[] = [];
  const sockets = new Set<Socket>();
  let got: string[];

  /** A workspace whose mail server is a local one. */
  const senderOn = async (stop: Stop, { secure = false, endless = false } = {}): Promise<limits.ResolvedSmtpSender> => {
    const server = mailServer(stop, (got = []), endless);
    servers.push(server);
    server.on('connection', (socket: Socket) => sockets.add(socket));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
      mode: 'tenant_smtp', senderId: 'sender-1', senderEmail: 'sales@acme.test', displayName: 'Acme',
      fromEmail: 'sales@acme.test', fromName: 'Acme', replyTo: 'sales@acme.test',
      smtp: { host: 'smtp.acme.test', port: (server.address() as AddressInfo).port, secure, user: 'sales@acme.test', password: 'pw' },
    };
  };
  const send = (sender: limits.ResolvedSmtpSender) => new MailService(config).sendWithSender(sender, MAIL);
  /** The local server has no certificate, so a session that has to get as far as the message runs without TLS. */
  const withoutTls = () => {
    const createTransport = nodemailer.createTransport;
    return jest.spyOn(nodemailer, 'createTransport').mockImplementation(((options: object) => createTransport({ ...options, requireTLS: false })) as never);
  };

  beforeEach(() => {
    // A workspace's server is a public host. Here its name leads to this machine.
    jest.spyOn(publicHost, 'assertPublicSmtpTarget').mockResolvedValue(undefined);
    jest.spyOn(egress, 'resolvePublic').mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    sockets.forEach((socket) => socket.destroy());
    sockets.clear();
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  });

  // Only the wait that is named is short: the other one is as long as always, and would outlast the test.
  it.each([
    ['says nothing', 'greeting', false, 'connectionTimeout'],
    ['says nothing where TLS comes first', 'greeting', true, 'connectionTimeout'],
    ['stops at the TLS handshake', 'TLS handshake', false, 'connectionTimeout'],
    ['greets and says no more', 'EHLO', false, 'socketTimeout'],
    ['never says that it took the message', 'message', false, 'socketTimeout'],
  ] as const)('a server that %s: the send ends, as a failure that may pass', async (_does, stop, secure, wait) => {
    // Long enough for a busy machine to get as far as the step at which the server stops.
    jest.replaceProperty(limits.SENDER_SMTP_WAITS, wait, stop === 'greeting' ? 300 : 1_500);
    if (stop === 'message') withoutTls();
    const failure = await send(await senderOn(stop, { secure })).catch(describeMailFailure);
    expect(failure).toEqual({ code: 'TRANSIENT', retry: true, message: expect.stringMatching(/timeout|timed out|never received/i) });
    expect(got.at(-1) ?? 'greeting').toBe(stop);
  });

  it('a server that never comes to the end of an answer: the send ends, as a failure that may pass', async () => {
    jest.replaceProperty(limits, 'SENDER_SMTP_SEND_MS', 300);
    const failure = await send(await senderOn('EHLO', { endless: true })).catch(describeMailFailure);
    expect(failure).toEqual({ code: 'TRANSIENT', retry: true, message: 'Message sending aborted' });
  });

  it('hands the message to a server that answers, in one session with every limit', async () => {
    const createTransport = withoutTls();
    await expect(send(await senderOn('never'))).resolves.toMatchObject({ to: MAIL.to, sentVia: 'own_smtp' });
    expect(got).toEqual(['EHLO', 'MAIL', 'RCPT', 'DATA', 'message']);
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({ connectionTimeout: 30_000, greetingTimeout: 30_000, socketTimeout: 120_000 }));
    // The other half of the time that one worker has for an email is for its file.
    expect(limits.SENDER_SMTP_SEND_MS).toBeLessThanOrEqual(CLAIM_TTL_MS / 2);
  });

  it.each([
    ['does not answer', 'greeting', 'connectionTimeout', 'smtp.acme.test did not answer in time. Check the host and the port (usually 587).'],
    ['stops answering', 'EHLO', 'socketTimeout', 'smtp.acme.test answered, but then took too long. Try again later.'],
  ] as const)('tells a person who tests a server that %s, and does not save its settings', async (_does, stop, wait, message) => {
    jest.replaceProperty(limits.SENDER_SMTP_WAITS, wait, 300);
    const { smtp } = await senderOn(stop);
    const identities = { findFirst: jest.fn().mockResolvedValue({ id: 'sender-1', email: 'sales@acme.test', displayName: 'Acme', status: EmailSenderStatus.VERIFIED }), update: jest.fn() };
    const senders = new EmailSenderService({ emailSenderIdentity: identities } as never, new MailService(config), config);
    await expect(senders.testSenderSmtp({ companyId: 'company-1' } as RequestUser, 'sender-1', smtp)).rejects.toMatchObject({ status: 400, message });
    expect(identities.update).not.toHaveBeenCalled();
  });
});
