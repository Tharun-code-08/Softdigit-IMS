import { ConfigService } from '@nestjs/config';
import { EmailSenderStatus } from '@prisma/client';
import { generateKeyPairSync, sign, type KeyObject } from 'crypto';
import { createServer as createPlainServer, type AddressInfo, type Server, type Socket } from 'net';
import * as nodemailer from 'nodemailer';
import { createServer as createTlsServer, TLSSocket } from 'tls';
import { EmailSenderService } from '../../modules/email-senders/email-sender.service';
import { encryptSecret } from '../crypto/secret-cipher';
import * as egress from '../net/safe-egress';
import type { RequestUser } from '../types/request-user';
import * as publicHost from '../utils/public-host';
import { MailService } from './mail.service';

const HOST = 'smtp.acme.test';
const KEY = 'test-key-for-unit-tests-only';
const user = { id: 'user-1', companyId: 'company-1' } as RequestUser;
const config = { get: () => undefined } as unknown as ConfigService;

/** A certificate for `host`, signed with its own key and valid for a day, in PEM. Made for one run, so no key is kept in the repository. */
function selfSigned(host: string, publicKey: KeyObject, privateKey: KeyObject): string {
  const der = (tag: number, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts);
    const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 0xff];
    return Buffer.concat([Buffer.from([tag, ...size]), body]);
  };
  const oid = (hex: string) => der(0x06, Buffer.from(hex, 'hex'));
  const time = (ms: number) => der(0x17, Buffer.from(`${new Date(ms).toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));
  const ecdsaWithSha256 = der(0x30, oid('2a8648ce3d040302'));
  const name = der(0x30, der(0x31, der(0x30, oid('550403'), der(0x0c, Buffer.from(host)))));
  const altName = der(0x30, oid('551d11'), der(0x04, der(0x30, der(0x82, Buffer.from(host)))));
  const day = 86_400_000;
  const body = der(
    0x30,
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([1])),
    ecdsaWithSha256,
    name,
    der(0x30, time(Date.now() - day), time(Date.now() + day)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, der(0x30, altName)),
  );
  const signature = der(0x03, Buffer.from([0]), sign('sha256', body, privateKey));
  return `-----BEGIN CERTIFICATE-----\n${der(0x30, body, ecdsaWithSha256, signature).toString('base64')}\n-----END CERTIFICATE-----\n`;
}

const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const identity = { key: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert: selfSigned(HOST, keys.publicKey, keys.privateKey) };

/** When a server speaks TLS: from the first byte, after STARTTLS, or never. */
type Tls = 'from the start' | 'after STARTTLS' | 'never';

/** As much of a mail server as a message needs. `got` is what it was sent, step by step. */
function mailServer(tls: Tls, got: string[]): Server {
  const converse = (socket: Socket, greet: boolean) => {
    const say = (line: string) => socket.write(`${line}\r\n`);
    let message: string | null = null;
    socket.on('error', () => undefined);
    const hear = (chunk: Buffer) => {
      if (message !== null) {
        message += chunk.toString('latin1');
        if (!message.endsWith('\r\n.\r\n')) return;
        got.push('message');
        message = null;
        say('250 ok');
        return;
      }
      for (const line of chunk.toString('latin1').split('\r\n').filter(Boolean)) {
        const command = line.split(' ')[0];
        got.push(command);
        if (command === 'EHLO') say(tls === 'after STARTTLS' && !(socket instanceof TLSSocket) ? '250-ready\r\n250 STARTTLS' : '250-ready\r\n250 AUTH PLAIN');
        else if (command === 'STARTTLS' && tls === 'after STARTTLS') {
          socket.off('data', hear);
          say('220 go on');
          converse(new TLSSocket(socket, { isServer: true, ...identity }), false);
        } else if (command === 'STARTTLS') say('502 not here');
        else if (command === 'AUTH') say('235 welcome');
        else if (command === 'DATA') {
          message = '';
          say('354 go on');
        } else say('250 ok');
      }
    };
    socket.on('data', hear);
    if (greet) say('220 ready');
  };
  return tls === 'from the start' ? createTlsServer(identity, (socket) => converse(socket, true)) : createPlainServer((socket) => converse(socket, true));
}

/** Port 465 is TLS from the first byte. Every other mail port starts in plain text and has to change to TLS before the sign-in. */
describe("The port of a workspace's own mail server decides how TLS starts", () => {
  const servers: Server[] = [];
  const sockets = new Set<Socket>();
  let got: string[];

  /** Every mail port leads to this server, which has a certificate for HOST. What is asked for about TLS stays as it is. */
  const listen = async (tls: Tls) => {
    const server = mailServer(tls, (got = []));
    servers.push(server);
    server.on('connection', (socket: Socket) => sockets.add(socket));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const createTransport = nodemailer.createTransport;
    jest.spyOn(nodemailer, 'createTransport').mockImplementation(((options: { tls: object }) =>
      createTransport({ ...options, port, tls: { ...options.tls, ca: identity.cert }, greetingTimeout: 1_000 } as never)) as never);
  };

  const settings = (port: number, secure: boolean) => ({ host: HOST, port, secure, user: 'sales@acme.test', password: 'pw' });
  const sendersWith = (saved: object = {}) => {
    const row = { id: 'sender-1', email: 'sales@acme.test', displayName: 'Acme', status: EmailSenderStatus.VERIFIED, ...saved };
    const identities = { findFirst: jest.fn().mockResolvedValue(row), update: jest.fn().mockResolvedValue(row) };
    return { identities, senders: new EmailSenderService({ emailSenderIdentity: identities } as never, new MailService(config), config) };
  };
  const savedRow = (smtpPort: number, smtpSecure: boolean | null) => ({
    smtpHost: HOST, smtpPort, smtpSecure, smtpUser: 'sales@acme.test', smtpPasswordEnc: encryptSecret('pw', KEY), smtpLastVerifiedAt: new Date(),
  });

  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, SMTP_CREDENTIALS_KEY: KEY });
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

  it.each([
    [465, 'from the start', false, true],
    [587, 'after STARTTLS', false, false],
    [587, 'after STARTTLS', true, false],
  ] as const)('a test on port %i reaches a server with TLS %s when `secure` is %s, and saves %s', async (port, tls, secure, saved) => {
    await listen(tls);
    const { senders, identities } = sendersWith();
    await expect(senders.testSenderSmtp(user, 'sender-1', settings(port, secure))).resolves.toMatchObject({ ok: true });
    expect(got).toEqual(expect.arrayContaining(['AUTH', 'message']));
    expect(identities.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ smtpPort: port, smtpSecure: saved }) }));
  });

  it.each([
    [465, 'from the start', false],
    [465, 'from the start', null],
    [587, 'after STARTTLS', true],
  ] as const)('mail goes out over a saved server on port %i with TLS %s whose `smtpSecure` is %s', async (port, tls, smtpSecure) => {
    await listen(tls);
    const sender = await sendersWith(savedRow(port, smtpSecure)).senders.resolveTenantSender('company-1');
    await new MailService(config).sendWithSender(sender, { to: 'customer@example.com', subject: 'Invoice', text: 'Invoice', html: '<p>Invoice</p>' });
    expect(got).toContain('message');
  });

  it.each([
    [465, false, true],
    [587, true, false],
    [25, false, false],
    [2525, false, false],
  ])('settings for port %i that are saved with `secure` %s are kept as %s', async (port, secure, saved) => {
    const { senders, identities } = sendersWith();
    await senders.configureSenderSmtp(user, 'sender-1', settings(port, secure));
    expect(identities.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ smtpPort: port, smtpSecure: saved }) }));
  });

  it.each([25, 587, 2525])('a server on port %i without TLS gets no password and no message', async (port) => {
    await listen('never');
    const { senders, identities } = sendersWith();
    await expect(senders.testSenderSmtp(user, 'sender-1', settings(port, true))).rejects.toThrow();
    expect(got).toEqual(['EHLO', 'STARTTLS']);
    expect(identities.update).not.toHaveBeenCalled();
  });
});
