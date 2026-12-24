import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as dns } from 'dns';
import * as nodemailer from 'nodemailer';
import * as egress from '../net/safe-egress';
import { describeMailFailure } from './mail-failure';
import { MailService } from './mail.service';

jest.mock('nodemailer');

/**
 * A tenant's own SMTP server is reached at the address that passed the egress check, so a
 * second, rebinding DNS answer cannot send the connection (and the credentials) to an
 * internal host; the certificate is still checked against the name.
 */
describe('MailService tenant SMTP transport', () => {
  const smtp = { host: 'smtp.example.com', port: 25, secure: false, user: 'u@example.com', password: 'pw' };
  const service = new MailService({ get: () => undefined } as unknown as ConfigService);
  const transport = { sendMail: jest.fn() };

  beforeEach(() => {
    jest.restoreAllMocks();
    (nodemailer.createTransport as jest.Mock).mockReset().mockReturnValue(transport);
  });

  it('connects to the checked address, checks TLS against the name, and requires STARTTLS', async () => {
    jest.spyOn(egress, 'resolvePublic').mockResolvedValue([{ address: '203.0.113.10', family: 4 }]);
    await (service as any).getSenderTransport('sender-1', smtp);
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: '203.0.113.10', port: 25, requireTLS: true, tls: expect.objectContaining({ servername: 'smtp.example.com' }) }),
    );
  });

  it('refuses a host that resolves to a non-public address', async () => {
    jest.spyOn(egress, 'resolvePublic').mockRejectedValue(new egress.EgressBlockedError('SMTP host smtp.example.com resolves to a non-public address'));
    await expect((service as any).getSenderTransport('sender-2', smtp)).rejects.toBeInstanceOf(BadRequestException);
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it.each([
    ['EAI_AGAIN', { code: 'TRANSIENT', retry: true }],
    ['ENOTFOUND', { code: 'NO_SENDER', retry: false }],
  ])('a look-up that ends with %s is told from an address that is not public', async (code, failure) => {
    jest.spyOn(dns, 'lookup').mockRejectedValueOnce(Object.assign(new Error(`getaddrinfo ${code} smtp.example.com`), { code }));
    const error = await (service as any).getSenderTransport('sender-4', smtp).catch((err: unknown) => err);
    expect(describeMailFailure(error)).toEqual({ ...failure, message: expect.stringMatching(/could not be (looked up|resolved)/) });
  });

  it('builds a new transport when the name starts resolving elsewhere', async () => {
    const resolve = jest.spyOn(egress, 'resolvePublic');
    resolve.mockResolvedValueOnce([{ address: '203.0.113.10', family: 4 }]);
    await (service as any).getSenderTransport('sender-3', smtp);
    resolve.mockResolvedValueOnce([{ address: '203.0.113.20', family: 4 }]);
    await (service as any).getSenderTransport('sender-3', smtp);
    expect(nodemailer.createTransport).toHaveBeenCalledTimes(2);
    expect((nodemailer.createTransport as jest.Mock).mock.calls[1][0].host).toBe('203.0.113.20');
  });
});
