import { ConfigService } from '@nestjs/config';
import { createServer as createHttpServer } from 'http';
import { createServer, type AddressInfo, type Server, type Socket } from 'net';
import type { Transporter } from 'nodemailer';
import { AwsSesIdentityClient } from '../../modules/email-senders/ses-identity.client';
import { describeMailFailure } from './mail-failure';
import { MailService } from './mail.service';
import { PLATFORM_MAIL_WAITS } from './platform-mail.constants';

type Manner = 'answers' | 'never greets' | 'never takes the message';

const MAIL = { template: 'backup_delivery', sensitive: true, to: 'owner@example.com', subject: 'Backup', text: 'Backup', html: '<p>Backup</p>' } as const;

/** As much of a mail server as nodemailer needs to hand over a message. */
function mailServer(manner: Manner): Server {
  return createServer((socket: Socket) => {
    const say = (line: string) => socket.write(`${line}\r\n`);
    let end: string | null = null;
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      if (end !== null) {
        end = (end + chunk.toString('latin1')).slice(-5);
        if (end !== '\r\n.\r\n') return;
        end = null;
        if (manner !== 'never takes the message') say('250 taken');
        return;
      }
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        if (line === 'DATA') end = '';
        say(line === 'DATA' ? '354 go on' : line === 'QUIT' ? '221 bye' : '250 ok');
      }
    });
    if (manner !== 'never greets') say('220 ready');
  });
}

/** As much of the Amazon SES API as its client needs. */
function sesApi(manner: Manner): Server {
  return createHttpServer((request, response) => {
    request.resume();
    if (manner === 'never takes the message') return;
    request.on('end', () => response.setHeader('content-type', 'application/json').end('{"MessageId":"taken"}'));
  });
}

describe('How long platform mail waits for its provider', () => {
  const env = process.env;
  const servers: Server[] = [];
  const sockets = new Set<Socket>();

  const listen = async (server: Server): Promise<number> => {
    servers.push(server);
    server.on('connection', (socket: Socket) => sockets.add(socket));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
  };
  const providers = {
    SMTP: async (manner: Manner) => ({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(await listen(mailServer(manner))) }),
    'Amazon SES': async (manner: Manner) => ({ MAIL_TRANSPORT: 'ses', SES_REGION: 'ap-south-1', AWS_ENDPOINT_URL_SESV2: `http://127.0.0.1:${await listen(sesApi(manner))}` }),
  };
  const mailOver = async (provider: keyof typeof providers, manner: Manner) => {
    // Nothing of the machine the test runs on: no account, profile or file of its own.
    process.env = { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', AWS_CONFIG_FILE: 'none', AWS_SHARED_CREDENTIALS_FILE: 'none', ...(await providers[provider](manner)) };
    return new MailService({ get: () => undefined } as unknown as ConfigService);
  };
  const limitTo = (milliseconds: number) => {
    jest.replaceProperty(PLATFORM_MAIL_WAITS, 'connectionTimeout', milliseconds);
    jest.replaceProperty(PLATFORM_MAIL_WAITS, 'socketTimeout', milliseconds);
  };

  afterEach(async () => {
    process.env = env;
    jest.restoreAllMocks();
    sockets.forEach((socket) => socket.destroy());
    sockets.clear();
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  });

  it.each([
    ['SMTP', 'never greets'],
    ['SMTP', 'never takes the message'],
    ['Amazon SES', 'never takes the message'],
  ] as const)('%s that %s: the send ends as a failed one, to be tried again', async (provider, manner) => {
    limitTo(300);
    const failure = await (await mailOver(provider, manner)).sendPlatformMail(MAIL).catch(describeMailFailure);
    expect(failure).toEqual({ code: 'TRANSIENT', retry: true, message: expect.stringMatching(/timeout|timed out|never received/i) });
  });

  it('gives every step a limit', async () => {
    const transportOver = async (provider: keyof typeof providers) => {
      const mail = await mailOver(provider, 'answers');
      await mail.sendPlatformMail(MAIL);
      return (await (mail as unknown as { getTransporter(): Promise<Transporter> }).getTransporter()).options;
    };
    expect(await transportOver('SMTP')).toMatchObject({ connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000 });
    const { SES } = (await transportOver('Amazon SES')) as unknown as { SES: { sesClient: { config: { requestHandler: { httpHandlerConfigs(): object } } } } };
    expect(SES.sesClient.config.requestHandler.httpHandlerConfigs()).toMatchObject({ connectionTimeout: 15_000, socketTimeout: 60_000 });
  });

  it('waits as long when a workspace sets up its own domain', async () => {
    const domainsOver = async (manner: Manner) => {
      await mailOver('Amazon SES', manner);
      return new AwsSesIdentityClient({ get: () => undefined } as unknown as ConfigService);
    };
    const domains = await domainsOver('answers');
    await domains.get('acme.in');
    const { config } = (domains as unknown as { ses(): { config: { requestHandler: { httpHandlerConfigs(): object } } } }).ses();
    expect(config.requestHandler.httpHandlerConfigs()).toMatchObject({ connectionTimeout: 15_000, socketTimeout: 60_000 });
    limitTo(300);
    await expect((await domainsOver('never takes the message')).get('acme.in')).rejects.toThrow(/timed out/);
  });
});
