import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { EmailSenderStatus, EmailSenderType } from '@prisma/client';
import { encryptSecret, getSmtpCredentialsKey } from '../../common/crypto/secret-cipher';
import { EmailSenderService } from './email-sender.service';
import { isPublicEmailDomain, parseEmailDomain, sentViaOf } from './email-sender.constants';

describe('email-sender.constants', () => {
  it('detects public email domains', () => {
    expect(isPublicEmailDomain('gmail.com')).toBe(true);
    expect(isPublicEmailDomain('softdigitconsulting.com')).toBe(false);
  });

  it('parses email domains', () => {
    expect(parseEmailDomain('Office@Softdigitconsulting.com')).toBe('softdigitconsulting.com');
  });
});

describe('EmailSenderService.resolveTenantSender', () => {
  const mail = {
    isConfigured: jest.fn().mockReturnValue(true),
    sendPlatformMail: jest.fn(),
    sendViaSmtp: jest.fn(),
  } as any;

  const prisma = {
    emailSenderIdentity: {
      count: jest.fn(),
      findFirst: jest.fn(),
    },
  } as any;

  const config = {
    get: jest.fn((key: string) => {
      if (key === 'MAIL_FROM') return 'office@softdigitconsulting.com';
      return undefined;
    }),
  } as any;

  const service = new EmailSenderService(prisma, mail, config);

  it('uses tenant SMTP for verified primary sender with configured SMTP', async () => {
    process.env.SMTP_CREDENTIALS_KEY = 'test-key-for-unit-tests-only';
    prisma.emailSenderIdentity.findFirst.mockResolvedValue({
      id: 's1',
      email: 'user@gmail.com',
      displayName: 'Tharun',
      senderType: EmailSenderType.PUBLIC_DOMAIN,
      status: EmailSenderStatus.VERIFIED,
      isPrimary: true,
      smtpHost: 'smtp.gmail.com',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: 'user@gmail.com',
      smtpPasswordEnc: require('../../common/crypto/secret-cipher').encryptSecret(
        'app-password',
        'test-key-for-unit-tests-only',
      ),
      smtpLastVerifiedAt: new Date(),
    });

    const resolved = await service.resolveTenantSender('company-1');
    expect(resolved.mode).toBe('tenant_smtp');
    expect(resolved.fromEmail).toBe('user@gmail.com');
    expect(resolved.replyTo).toBe('user@gmail.com');
    expect(resolved.mode === 'tenant_smtp' && resolved.smtp.host).toBe('smtp.gmail.com');
  });
});

describe('EmailSenderService.reencryptLegacySmtpPasswords', () => {
  const cipher = require('../../common/crypto/secret-cipher');
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('re-encrypts passwords stored under the JWT secret with SMTP_CREDENTIALS_KEY', async () => {
    process.env.JWT_SECRET = 'jwt-secret';
    delete process.env.APP_SECRET;
    process.env.SMTP_CREDENTIALS_KEY = 'dedicated-key';
    const legacy = cipher.encryptSecret('pw', 'jwt-secret');
    const current = cipher.encryptSecret('pw2', 'dedicated-key');
    const prisma = {
      emailSenderIdentity: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'a', smtpPasswordEnc: legacy },
          { id: 'b', smtpPasswordEnc: current },
          { id: 'c', smtpPasswordEnc: cipher.encryptSecret('x', 'unknown') },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    } as any;
    const service = new EmailSenderService(prisma, {} as any, { get: jest.fn() } as any);

    await expect(service.reencryptLegacySmtpPasswords()).resolves.toBe(1);
    expect(prisma.emailSenderIdentity.updateMany).toHaveBeenCalledTimes(1);
    const call = prisma.emailSenderIdentity.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'a', smtpPasswordEnc: legacy });
    expect(cipher.decryptSecret(call.data.smtpPasswordEnc, 'dedicated-key')).toBe('pw');
  });
});

describe('EmailSenderService.resolveTenantSender with a Softdigit address', () => {
  const workspaceSender = { mode: 'workspace_address', senderId: 'addr-1', companyId: 'company-1', fromEmail: 'ramraj@mail.softdigitconsulting.com', dailyCap: 200 };
  const smtpRow = {
    id: 's1', email: 'sales@ramraj.test', displayName: 'Ramraj', senderType: EmailSenderType.CUSTOM_DOMAIN, status: EmailSenderStatus.VERIFIED,
    isPrimary: true, smtpHost: 'smtp.ramraj.test', smtpPort: 587, smtpSecure: false, smtpUser: 'sales@ramraj.test', smtpLastVerifiedAt: new Date(),
  };
  const build = (lookup: unknown, ownSender: unknown) => {
    const prisma = { emailSenderIdentity: { findFirst: jest.fn().mockResolvedValue(ownSender) } } as any;
    const workspaceMail = { resolveSender: jest.fn().mockResolvedValue(lookup), reserve: jest.fn(), release: jest.fn() } as any;
    return { service: new EmailSenderService(prisma, {} as any, { get: () => undefined } as any, workspaceMail), prisma, workspaceMail };
  };
  const ownSender = () => {
    process.env.SMTP_CREDENTIALS_KEY = 'test-key-for-unit-tests-only';
    return { ...smtpRow, smtpPasswordEnc: encryptSecret('app-password', getSmtpCredentialsKey()) };
  };

  it('sends from the Softdigit address when one is switched on, without looking at the own mail server', async () => {
    const { service, prisma } = build({ sender: workspaceSender }, ownSender());
    await expect(service.resolveTenantSender('company-1')).resolves.toBe(workspaceSender);
    expect(prisma.emailSenderIdentity.findFirst).not.toHaveBeenCalled();
  });

  it('uses the own mail server when there is no Softdigit address', async () => {
    const { service } = build(null, ownSender());
    await expect(service.resolveTenantSender('company-1')).resolves.toMatchObject({ mode: 'tenant_smtp', fromEmail: 'sales@ramraj.test' });
  });

  it('falls back to the own mail server when the Softdigit address may not send', async () => {
    const { service } = build({ blocked: 'Sending from your Softdigit address is paused.' }, ownSender());
    await expect(service.resolveTenantSender('company-1')).resolves.toMatchObject({ mode: 'tenant_smtp' });
  });

  it('says why the Softdigit address cannot send when there is no own mail server either', async () => {
    const { service } = build({ blocked: 'Sending from your Softdigit address is paused.' }, null);
    await expect(service.resolveTenantSender('company-1')).rejects.toThrow('Sending from your Softdigit address is paused.');
    await expect(service.resolveWorkspaceSender('company-1')).rejects.toThrow(/paused/);
  });

  it('passes the daily cap on to the workspace mail service', async () => {
    const { service, workspaceMail } = build({ sender: workspaceSender }, null);
    await service.reserveWorkspaceMail(workspaceSender as any, 3);
    await service.releaseWorkspaceMail(workspaceSender as any, 3);
    expect(workspaceMail.reserve).toHaveBeenCalledWith(workspaceSender, 3);
    expect(workspaceMail.release).toHaveBeenCalledWith(workspaceSender, 3);
  });
});

describe('EmailSenderService with an own verified domain (mail plan 3.2)', () => {
  const domainSender = { mode: 'own_domain', senderId: 'i-1', companyId: 'company-1', fromEmail: 'sales@acme.in', dailyCap: 200 };
  const workspaceSender = { mode: 'workspace_address', senderId: 'addr-1', companyId: 'company-1', fromEmail: 'ramraj@mail.softdigitconsulting.com', dailyCap: 200 };
  const relaySender = { mode: 'platform_relay', companyId: 'company-1', fromName: 'Acme', replyTo: 'shop@acme.in', dailyCap: 25 };
  const build = (own: unknown, workspace: unknown = null) => {
    const prisma = { emailSenderIdentity: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0) } } as any;
    const workspaceMail = { resolveSender: jest.fn().mockResolvedValue(workspace), resolveRelay: jest.fn().mockResolvedValue({ sender: relaySender }), reserve: jest.fn(), release: jest.fn() } as any;
    const ownDomain = { resolve: jest.fn().mockResolvedValue(own) } as any;
    return { service: new EmailSenderService(prisma, {} as any, { get: () => undefined } as any, workspaceMail, null, ownDomain), workspaceMail, ownDomain, prisma };
  };

  it('puts the own domain first, ahead of a Softdigit address and the platform address', async () => {
    const { service, workspaceMail } = build({ sender: domainSender }, { sender: workspaceSender });
    await expect(service.resolveBusinessSender('company-1')).resolves.toBe(domainSender);
    await expect(service.resolveTenantSender('company-1')).resolves.toBe(domainSender);
    expect(workspaceMail.resolveSender).not.toHaveBeenCalled();
    expect(workspaceMail.resolveRelay).not.toHaveBeenCalled();
  });

  it('carries on to the next way of sending when the workspace has no own domain it may use', async () => {
    await expect(build(null, { sender: workspaceSender }).service.resolveBusinessSender('company-1')).resolves.toBe(workspaceSender);
    await expect(build(null).service.resolveBusinessSender('company-1')).resolves.toBe(relaySender);
  });

  it('refuses, and does not fall back to a shared address, while the workspace is paused for bounces or spam', async () => {
    const paused = build({ blockedKind: 'paused', blocked: 'Sending from your own domain is paused.' }, { sender: workspaceSender });
    await expect(paused.service.resolveBusinessSender('company-1')).rejects.toThrow('Sending from your own domain is paused.');
    await expect(paused.service.resolveTenantSender('company-1')).rejects.toThrow('Sending from your own domain is paused.');
    expect(paused.workspaceMail.resolveRelay).not.toHaveBeenCalled();
  });

  it('counts its mail against the same daily cap as a Softdigit address', async () => {
    const { service, workspaceMail } = build({ sender: domainSender });
    await service.reserveWorkspaceMail(domainSender as any, 2);
    await service.releaseWorkspaceMail(domainSender as any, 2);
    expect(workspaceMail.reserve).toHaveBeenCalledWith(domainSender, 2);
    expect(workspaceMail.release).toHaveBeenCalledWith(domainSender, 2);
  });

  it('does not count an address that only the provider verified as a verified own mail server', async () => {
    const { service, prisma } = build(null);
    await service.hasVerifiedPrimarySender('company-1');
    expect(prisma.emailSenderIdentity.count.mock.calls[0][0].where).toEqual({
      companyId: 'company-1',
      isPrimary: true,
      status: EmailSenderStatus.VERIFIED,
      NOT: { smtpHost: null, domain: { is: { sesIdentity: { not: null } } } },
    });
  });
});

describe('EmailSenderService.testSenderSmtp (a person tries the mail server they set up)', () => {
  const smtp = { host: '8.8.8.8', port: 587, secure: false, user: 'sales@acme.in', password: 'pw' };
  const build = (sendViaSmtp: jest.Mock) => {
    const row = { id: 's1', email: 'sales@acme.in', displayName: 'Acme', status: EmailSenderStatus.VERIFIED };
    const identities = { findFirst: jest.fn().mockResolvedValue(row), update: jest.fn() };
    return { identities, test: () => new EmailSenderService({ emailSenderIdentity: identities } as any, { sendViaSmtp } as any, {} as any).testSenderSmtp({ companyId: 'c1' } as any, 's1', smtp) };
  };

  it('saves the settings once the test email went out', async () => {
    const { identities, test } = build(jest.fn().mockResolvedValue({}));
    await expect(test()).resolves.toMatchObject({ ok: true, to: 'sales@acme.in' });
    expect(identities.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ smtpHost: '8.8.8.8', smtpLastVerifiedAt: expect.any(Date) }) }));
  });

  it('says in one short line what the server said when it refuses, and saves nothing', async () => {
    const refused = Object.assign(new Error(`Invalid login: 535-Authentication failed\n535 ${'See the manual. '.repeat(99)}`), { code: 'EAUTH' });
    const { identities, test } = build(jest.fn().mockRejectedValue(refused));
    await expect(test()).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/^The test email could not be sent: Invalid login: 535-Authentication failed 535 See the manual\..{200,300}$/) });
    expect(identities.update).not.toHaveBeenCalled();
  });

  it('says that the server took too long when the whole send did', async () => {
    const ended = Object.assign(new Error('Message sending aborted'), { code: 'EABORT' });
    await expect(build(jest.fn().mockRejectedValue(ended)).test()).rejects.toMatchObject({ status: 400, message: '8.8.8.8 answered, but then took too long. Try again later.' });
  });

  it('passes on an answer that is already meant for the person', async () => {
    const answer = new ServiceUnavailableException('The SMTP host could not be looked up. Check its name, or try again in a few minutes.');
    await expect(build(jest.fn().mockRejectedValue(answer)).test()).rejects.toBe(answer);
  });
});

describe('sentViaOf', () => {
  it('names every way of sending', () => {
    expect(sentViaOf('tenant_smtp')).toBe('own_smtp');
    expect(sentViaOf('workspace_address')).toBe('workspace');
    expect(sentViaOf('own_domain')).toBe('own_domain');
    expect(sentViaOf('platform_relay')).toBe('relay');
  });
});

describe('EmailSenderService.resolveBusinessSender (who a business document goes out as)', () => {
  const workspaceSender = { mode: 'workspace_address', senderId: 'addr-1', companyId: 'company-1', fromEmail: 'ramraj@mail.softdigitconsulting.com', dailyCap: 200 };
  const relaySender = { mode: 'platform_relay', companyId: 'company-1', fromName: 'Ramraj Cotton', replyTo: 'shop@ramraj.test', dailyCap: 25 };
  const smtpRow = {
    id: 's1', email: 'sales@ramraj.test', displayName: 'Ramraj', senderType: EmailSenderType.CUSTOM_DOMAIN, status: EmailSenderStatus.VERIFIED,
    isPrimary: true, smtpHost: 'smtp.ramraj.test', smtpPort: 587, smtpSecure: false, smtpUser: 'sales@ramraj.test', smtpLastVerifiedAt: new Date(),
  };
  const build = (lookup: unknown, ownSender: unknown, relay: unknown = { sender: relaySender }) => {
    const prisma = {
      emailSenderIdentity: { findFirst: jest.fn().mockResolvedValue(ownSender), count: jest.fn().mockResolvedValue(ownSender ? 1 : 0) },
    } as any;
    const workspaceMail = { resolveSender: jest.fn().mockResolvedValue(lookup), resolveRelay: jest.fn().mockResolvedValue(relay) } as any;
    return { service: new EmailSenderService(prisma, {} as any, { get: () => undefined } as any, workspaceMail), workspaceMail };
  };
  const ownSender = () => {
    process.env.SMTP_CREDENTIALS_KEY = 'test-key-for-unit-tests-only';
    return { ...smtpRow, smtpPasswordEnc: encryptSecret('app-password', getSmtpCredentialsKey()) };
  };

  it('prefers the Softdigit address, then the own mail server, then the platform address', async () => {
    await expect(build({ sender: workspaceSender }, ownSender()).service.resolveBusinessSender('company-1')).resolves.toBe(workspaceSender);
    await expect(build(null, ownSender()).service.resolveBusinessSender('company-1')).resolves.toMatchObject({ mode: 'tenant_smtp', fromEmail: 'sales@ramraj.test' });
    const none = build(null, null);
    await expect(none.service.resolveBusinessSender('company-1')).resolves.toBe(relaySender);
    expect(none.workspaceMail.resolveRelay).toHaveBeenCalledWith('company-1');
  });

  it('never looks at the relay when the workspace has an own mail server', async () => {
    const own = build(null, ownSender());
    await own.service.resolveBusinessSender('company-1');
    expect(own.workspaceMail.resolveRelay).not.toHaveBeenCalled();
  });

  it('does not hide a mail server that is set up but not working behind the platform address', async () => {
    const broken = { ...ownSender(), smtpPasswordEnc: null, smtpHost: null };
    const { service, workspaceMail } = build(null, broken);
    await expect(service.resolveBusinessSender('company-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(workspaceMail.resolveRelay).not.toHaveBeenCalled();
  });

  it('falls back to the own mail server when the Softdigit address may not send', async () => {
    const { service } = build({ blocked: 'Sending from your Softdigit address is paused.', blockedKind: 'paused' }, ownSender());
    await expect(service.resolveBusinessSender('company-1')).resolves.toMatchObject({ mode: 'tenant_smtp' });
  });

  it('refuses, with the reason, a workspace whose Softdigit address is paused and that has no server of its own', async () => {
    const paused = build({ blocked: 'Sending from your Softdigit address is paused.', blockedKind: 'paused' }, null);
    await expect(paused.service.resolveBusinessSender('company-1')).rejects.toThrow('Sending from your Softdigit address is paused.');
    expect(paused.workspaceMail.resolveRelay).not.toHaveBeenCalled();
  });

  it('uses the platform address for a workspace whose Softdigit address only needs a plan it no longer has', async () => {
    const { service } = build({ blocked: 'Your Softdigit address needs a paid plan.', blockedKind: 'plan' }, null);
    await expect(service.resolveBusinessSender('company-1')).resolves.toBe(relaySender);
  });

  it('says why the platform address cannot be used (paused, subscription ended)', async () => {
    const { service } = build(null, null, { blocked: 'Sending from the SoftdigitIMS address is paused for your workspace.' });
    await expect(service.resolveBusinessSender('company-1')).rejects.toThrow(/paused for your workspace/);
  });
});
