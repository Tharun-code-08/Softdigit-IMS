import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { EmailSenderStatus, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { SES_VERIFY_WINDOW_MS } from './own-domain.constants';
import { SenderDomainSesService, domainsOverlap } from './sender-domain-ses.service';
import { SesIdentityAlreadyExistsError, type SesIdentityClient, type SesIdentityState } from './ses-identity.client';

type Row = Record<string, any>;

const TOKENS = ['tok1aaaa', 'tok2bbbb', 'tok3cccc'];
const pending = (over: Partial<SesIdentityState> = {}): SesIdentityState => ({
  verifiedForSending: false, dkimStatus: 'PENDING', dkimTokens: TOKENS, dkimHostedZone: null, mailFromDomain: null, mailFromStatus: null, ...over,
});
const owner = (companyId = 'co-1'): RequestUser => ({ id: 'u-1', companyId, role: RoleName.OWNER, email: 'o@acme.test' }) as unknown as RequestUser;
const paidCompany = { subscriptionPlan: SubscriptionPlan.PRO, subscriptionStatus: SubscriptionStatus.ACTIVE, trialEndsAt: null, subscriptionEndsAt: new Date(Date.now() + 30 * 86400000) };

/** The few queries the service makes, kept in memory so the rules (not the mocks) are what the tests check. */
function build(opts: { env?: Record<string, string>; company?: Row | null; rows?: Row[] } = {}) {
  const rows: Row[] = (opts.rows ?? []).map((r) => ({ dkimTokens: [], sesIdentity: null, verifiedForSending: false, dkimStatus: null, ...r }));
  let seq = 0;
  const copy = (r: Row | undefined) => (r ? { ...r } : null);
  const match = (r: Row, where: Row): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'companyId_domain') return r.companyId === (v as Row).companyId && r.domain === (v as Row).domain;
      if (v && typeof v === 'object' && 'not' in (v as Row)) return r[k] !== (v as Row).not && !(((v as Row).not === null) && r[k] == null);
      return r[k] === v;
    });
  const identities: Row[] = [];
  const prisma = {
    company: { findUnique: jest.fn().mockResolvedValue(opts.company === undefined ? paidCompany : opts.company) },
    emailSenderDomain: {
      // Copies, as the database returns: a row read earlier must not change when it is updated later.
      findUnique: jest.fn(async ({ where }: Row) => copy(rows.find((r) => match(r, where)))),
      findFirst: jest.fn(async ({ where }: Row) => copy(rows.find((r) => match(r, where)))),
      count: jest.fn(async ({ where }: Row) => rows.filter((r) => match(r, { ...where, id: undefined }) && r.id !== where.id?.not).length),
      create: jest.fn(async ({ data }: Row) => {
        if (data.sesIdentity && rows.some((r) => r.sesIdentity && r.domain === data.domain)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const row = { id: `d-${++seq}`, dkimTokens: [], verifiedForSending: false, dkimStatus: null, ...data };
        rows.push(row);
        return { ...row };
      }),
      update: jest.fn(async ({ where, data }: Row) => {
        const row = rows.find((r) => r.id === where.id)!;
        if (data.sesIdentity && rows.some((r) => r !== row && r.sesIdentity && r.domain === row.domain)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        Object.assign(row, data);
        return { ...row };
      }),
      delete: jest.fn(async ({ where }: Row) => { rows.splice(rows.findIndex((r) => r.id === where.id), 1); }),
      findMany: jest.fn(async () => rows.map((r) => ({ ...r }))),
    },
    emailSenderIdentity: {
      updateMany: jest.fn(async (args: Row) => { identities.push(args); return { count: 1 }; }),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const ses: jest.Mocked<SesIdentityClient> = {
    region: jest.fn().mockReturnValue('ap-south-1'),
    create: jest.fn().mockResolvedValue(pending()),
    get: jest.fn().mockResolvedValue(pending()),
    setMailFrom: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const audit = { logTenant: jest.fn().mockResolvedValue(undefined) };
  const env: Record<string, string> = { OWN_DOMAIN_SENDING_ENABLED: 'true', SES_BUSINESS_CONFIGURATION_SET: 'softdigit-business', MAIL_FROM: 'no-reply@softdigitconsulting.com', ...(opts.env ?? {}) };
  const workspaceMail = { relayPauseReason: jest.fn().mockResolvedValue(null) };
  const service = new SenderDomainSesService(prisma as any, { get: (k: string) => env[k] } as any, audit as any, ses, workspaceMail as any);
  return { service, prisma, ses, audit, rows, identities, workspaceMail };
}

describe('SenderDomainSesService.connect', () => {
  it('is off until the switch is on', async () => {
    const { service, ses } = build({ env: { OWN_DOMAIN_SENDING_ENABLED: '' } });
    await expect(service.connect(owner(), 'acme.in')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(ses.create).not.toHaveBeenCalled();
  });

  it('is for the owner of a workspace whose plan includes it', async () => {
    const { service, ses } = build();
    await expect(service.connect({ ...owner(), role: RoleName.ADMIN } as RequestUser, 'acme.in')).rejects.toBeInstanceOf(ForbiddenException);
    const trial = build({ company: { ...paidCompany, subscriptionPlan: SubscriptionPlan.TRIAL } });
    await expect(trial.service.connect(owner(), 'acme.in')).rejects.toThrow(/requires/);
    expect(ses.create).not.toHaveBeenCalled();
    expect(trial.ses.create).not.toHaveBeenCalled();
  });

  it.each([
    ['gmail.com'], ['https://acme.in'], ['me@acme.in'], ['acme'], ['softdigitconsulting.com'], ['news.softdigitconsulting.com'],
    ['mail.softdigitconsulting.com'], ['softdigitconsulting.com.'],
  ])('refuses %s', async (name) => {
    const { service, ses } = build();
    await expect(service.connect(owner(), name)).rejects.toBeInstanceOf(BadRequestException);
    expect(ses.create).not.toHaveBeenCalled();
  });

  it("refuses the platform's other sending domains and their parents", async () => {
    const { service } = build({ env: { WORKSPACE_MAIL_DOMAIN: 'mail.softdigit.test', MARKETING_FROM: 'news@news.softdigit.test', MAIL_FROM: 'no-reply@softdigit.test' } });
    for (const name of ['mail.softdigit.test', 'softdigit.test', 'news.softdigit.test', 'x.mail.softdigit.test']) {
      await expect(service.connect(owner(), name)).rejects.toThrow(/used by SoftdigitIMS itself/);
    }
    expect(domainsOverlap('mail.acme.in', 'acme.in')).toBe(true);
    expect(domainsOverlap('acme.in', 'notacme.in')).toBe(false);
  });

  it('asks the provider for the identity, keeps the records to publish, and sets the bounce domain', async () => {
    const { service, ses, prisma, audit } = build();
    const setup = await service.connect(owner(), ' Acme.IN ');
    expect(ses.create).toHaveBeenCalledWith('acme.in', 'softdigit-business');
    expect(ses.setMailFrom).toHaveBeenCalledWith('acme.in', 'bounce.acme.in');
    expect(setup).toMatchObject({ domain: 'acme.in', method: 'ses_dkim', status: 'pending', verifiedForSending: false });
    const cname = setup.records.filter((r) => r.type === 'CNAME');
    expect(cname).toEqual(TOKENS.map((t) => ({ purpose: 'dkim', type: 'CNAME', host: `${t}._domainkey.acme.in`, value: `${t}.dkim.amazonses.com`, required: true })));
    expect(setup.records.find((r) => r.purpose === 'mail_from_mx')).toMatchObject({ host: 'bounce.acme.in', value: 'feedback-smtp.ap-south-1.amazonses.com', priority: 10, required: false });
    expect(setup.records.find((r) => r.purpose === 'mail_from_spf')).toMatchObject({ host: 'bounce.acme.in', required: false });
    expect(setup.records.filter((r) => r.required)).toHaveLength(3);
    expect(prisma.emailSenderDomain.create).toHaveBeenCalledTimes(1);
    expect(audit.logTenant).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ entityType: 'SENDER_DOMAIN', newValues: { domain: 'acme.in', method: 'ses_dkim' } }));
  });

  it('points the records at the zone the provider names, and falls back to its usual one', async () => {
    const named = build();
    named.ses.create.mockResolvedValue(pending({ dkimHostedZone: 'dkim.ap-south-1.amazonses.com' }));
    const setup = await named.service.connect(owner(), 'acme.in');
    expect(setup.records.filter((r) => r.required).map((r) => r.value)).toEqual(TOKENS.map((t) => `${t}.dkim.ap-south-1.amazonses.com`));
    const unnamed = await build().service.connect(owner(), 'acme.in');
    expect(unnamed.records.filter((r) => r.required).map((r) => r.value)).toEqual(TOKENS.map((t) => `${t}.dkim.amazonses.com`));
  });

  it('does not ask the provider again for a domain it already holds for this workspace', async () => {
    const { service, ses } = build();
    await service.connect(owner(), 'acme.in');
    ses.create.mockClear();
    await expect(service.connect(owner(), 'acme.in')).resolves.toMatchObject({ domain: 'acme.in' });
    expect(ses.create).not.toHaveBeenCalled();
  });

  it('does not let a second workspace take a domain the first one holds', async () => {
    const { service, ses } = build({ rows: [{ id: 'd-0', companyId: 'co-2', domain: 'acme.in', sesIdentity: 'acme.in', dkimTokens: TOKENS }] });
    await expect(service.connect(owner('co-1'), 'acme.in')).rejects.toBeInstanceOf(ConflictException);
    expect(ses.create).not.toHaveBeenCalled();
  });

  it('is not fooled by a legacy record of the same domain at another workspace', async () => {
    const { service, ses } = build({ rows: [{ id: 'd-0', companyId: 'co-2', domain: 'acme.in', sesIdentity: null }] });
    await expect(service.connect(owner('co-1'), 'acme.in')).resolves.toMatchObject({ status: 'pending' });
    expect(ses.create).toHaveBeenCalled();
  });

  it('when two claims race, the database decides and the loser is told', async () => {
    const { service, ses, prisma } = build();
    prisma.emailSenderDomain.findFirst.mockResolvedValueOnce(null);
    prisma.emailSenderDomain.create.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }));
    await expect(service.connect(owner(), 'acme.in')).rejects.toBeInstanceOf(ConflictException);
    expect(ses.create).not.toHaveBeenCalled();
  });

  it('never takes over an identity the provider already holds, and gives its claim back', async () => {
    const { service, ses, rows } = build();
    ses.create.mockRejectedValue(new SesIdentityAlreadyExistsError('acme.in'));
    await expect(service.connect(owner(), 'acme.in')).rejects.toThrow(/Contact support/);
    expect(ses.get).not.toHaveBeenCalled();
    expect(rows).toHaveLength(0);
  });

  it('takes back only its own half-finished attempt, and only while it is still waiting for records', async () => {
    const half = { id: 'd-0', companyId: 'co-1', domain: 'acme.in', sesIdentity: 'acme.in', dkimTokens: [] };
    const waiting = build({ rows: [{ ...half }] });
    waiting.ses.create.mockRejectedValue(new SesIdentityAlreadyExistsError('acme.in'));
    waiting.ses.get.mockResolvedValue(pending());
    await expect(waiting.service.connect(owner(), 'acme.in')).resolves.toMatchObject({ status: 'pending' });
    expect(waiting.rows[0].dkimTokens).toEqual(TOKENS);

    const verified = build({ rows: [{ ...half }] });
    verified.ses.create.mockRejectedValue(new SesIdentityAlreadyExistsError('acme.in'));
    verified.ses.get.mockResolvedValue(pending({ verifiedForSending: true, dkimStatus: 'SUCCESS' }));
    await expect(verified.service.connect(owner(), 'acme.in')).rejects.toThrow(/Contact support/);
  });

  it('gives the claim back when the provider is unreachable, so the domain is not stuck to the workspace', async () => {
    const { service, ses, rows } = build();
    ses.create.mockRejectedValue(new Error('socket hang up'));
    await expect(service.connect(owner(), 'acme.in')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(rows).toHaveLength(0);
  });

  it('turns an older TXT-record row into a provider-managed one, and puts it back if the provider refuses', async () => {
    const legacy = { id: 'd-0', companyId: 'co-1', domain: 'acme.in', status: EmailSenderStatus.VERIFIED, dkimHost: 'h', dkimValue: 'v', sesIdentity: null, sesRequestedAt: null, sesError: null };
    const ok = build({ rows: [{ ...legacy }] });
    await ok.service.connect(owner(), 'acme.in');
    expect(ok.rows).toHaveLength(1);
    expect(ok.rows[0]).toMatchObject({ sesIdentity: 'acme.in', dkimTokens: TOKENS });

    const refused = build({ rows: [{ ...legacy }] });
    refused.ses.create.mockRejectedValue(new Error('denied'));
    await expect(refused.service.connect(owner(), 'acme.in')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(refused.rows).toHaveLength(1);
    expect(refused.rows[0]).toMatchObject({ sesIdentity: null, dkimHost: 'h' });
  });

  it('does not stop for the optional bounce domain', async () => {
    const { service, ses } = build();
    ses.setMailFrom.mockRejectedValue(new Error('AccessDenied'));
    const setup = await service.connect(owner(), 'acme.in');
    expect(setup.records.filter((r) => r.required)).toHaveLength(3);
    expect(setup.mailFromStatus).toBeNull();
  });
});

describe('SenderDomainSesService.check / refresh', () => {
  const connected = (over: Row = {}) => ({
    id: 'd-1', companyId: 'co-1', domain: 'acme.in', sesIdentity: 'acme.in', dkimTokens: TOKENS, dkimStatus: 'PENDING', verifiedForSending: false,
    sesRequestedAt: new Date(), ...over,
  });

  it('marks the domain, and its addresses with no mail server of their own, verified once the provider says so', async () => {
    const { service, ses, rows, identities } = build({ rows: [connected()] });
    ses.get.mockResolvedValue(pending({ verifiedForSending: true, dkimStatus: 'SUCCESS' }));
    const setup = await service.check(owner(), 'acme.in');
    expect(setup).toMatchObject({ status: 'verified', verifiedForSending: true, error: null });
    // The older TXT-check columns are not this kind of domain's to write: they would outlive a lapse or a disconnect.
    expect(rows[0]).toMatchObject({ verifiedForSending: true });
    expect(rows[0].status).toBeUndefined();
    expect(rows[0].verifiedAt).toBeUndefined();
    expect(identities).toContainEqual(expect.objectContaining({ where: expect.objectContaining({ smtpHost: null, domainId: 'd-1' }), data: expect.objectContaining({ status: EmailSenderStatus.VERIFIED }) }));
  });

  it('needs the provider to say both: verified for sending and DKIM successful', async () => {
    const { service, ses, rows } = build({ rows: [connected()] });
    ses.get.mockResolvedValue(pending({ verifiedForSending: true, dkimStatus: 'PENDING' }));
    await service.check(owner(), 'acme.in');
    expect(rows[0].verifiedForSending).toBe(false);
  });

  it('stays pending, quietly, while the records are not there yet', async () => {
    const { service, rows } = build({ rows: [connected()] });
    const setup = await service.check(owner(), 'acme.in');
    expect(setup).toMatchObject({ status: 'pending', error: null });
    expect(rows[0].verifiedForSending).toBe(false);
  });

  it('keeps what it knew when the provider cannot be reached', async () => {
    const { service, ses, prisma } = build({ rows: [connected()] });
    ses.get.mockRejectedValue(new Error('timeout'));
    await expect(service.check(owner(), 'acme.in')).resolves.toMatchObject({ status: 'pending' });
    expect(prisma.emailSenderDomain.update).not.toHaveBeenCalled();
  });

  it('fails a domain the provider no longer has', async () => {
    const { service, ses } = build({ rows: [connected()] });
    ses.get.mockResolvedValue(null);
    await expect(service.check(owner(), 'acme.in')).resolves.toMatchObject({ status: 'failed', verifiedForSending: false, error: expect.stringMatching(/no longer has/) });
  });

  it('gives up after 72 hours without the records, saying what to check', async () => {
    const { service } = build({ rows: [connected({ sesRequestedAt: new Date(Date.now() - SES_VERIFY_WINDOW_MS - 60_000) })] });
    await expect(service.check(owner(), 'acme.in')).resolves.toMatchObject({ status: 'failed', error: expect.stringMatching(/CNAME/) });
  });

  it('stops sending as soon as a verified domain loses its records', async () => {
    const { service, ses, rows, identities } = build({ rows: [connected({ verifiedForSending: true, dkimStatus: 'SUCCESS' })] });
    ses.get.mockResolvedValue(pending({ verifiedForSending: false, dkimStatus: 'FAILED' }));
    await service.check(owner(), 'acme.in');
    expect(rows[0].verifiedForSending).toBe(false);
    expect(identities).toContainEqual(expect.objectContaining({ data: { status: EmailSenderStatus.PENDING } }));
  });

  it("only reads this workspace's domains", async () => {
    const { service } = build({ rows: [connected({ companyId: 'co-2' })] });
    await expect(service.check(owner('co-1'), 'acme.in')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a domain that is not connected this way', async () => {
    const { service } = build({ rows: [connected({ sesIdentity: null })] });
    await expect(service.check(owner(), 'acme.in')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('SenderDomainSesService.restart', () => {
  const failed = { id: 'd-1', companyId: 'co-1', domain: 'acme.in', sesIdentity: 'acme.in', dkimTokens: ['old1', 'old2', 'old3'], dkimStatus: 'FAILED', verifiedForSending: false, sesRequestedAt: new Date(0) };

  it('removes the identity and asks for a new one, keeping the claim on the domain throughout', async () => {
    const { service, ses, rows } = build({ rows: [{ ...failed }] });
    ses.create.mockResolvedValue(pending({ dkimTokens: ['new1', 'new2', 'new3'] }));
    const setup = await service.restart(owner(), 'acme.in');
    expect(ses.delete).toHaveBeenCalledWith('acme.in');
    expect(ses.delete.mock.invocationCallOrder[0]).toBeLessThan(ses.create.mock.invocationCallOrder[0]);
    expect(setup).toMatchObject({ status: 'pending' });
    expect(setup.records.filter((r) => r.required).map((r) => r.host)).toEqual(['new1', 'new2', 'new3'].map((t) => `${t}._domainkey.acme.in`));
    expect(rows).toHaveLength(1);
    expect(rows[0].sesRequestedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it('is for the owner, and for a domain that is theirs', async () => {
    const { service, ses } = build({ rows: [{ ...failed }] });
    await expect(service.restart({ ...owner(), role: RoleName.ADMIN } as RequestUser, 'acme.in')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.restart(owner('co-2'), 'acme.in')).rejects.toBeInstanceOf(NotFoundException);
    expect(ses.delete).not.toHaveBeenCalled();
  });

  it('changes nothing when the provider cannot remove the old identity', async () => {
    const { service, ses, rows } = build({ rows: [{ ...failed }] });
    ses.delete.mockRejectedValue(new Error('timeout'));
    await expect(service.restart(owner(), 'acme.in')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(ses.create).not.toHaveBeenCalled();
    expect(rows[0].dkimTokens).toEqual(['old1', 'old2', 'old3']);
  });
});

describe('SenderDomainSesService.checkPending', () => {
  it('does nothing while the feature is off', async () => {
    const { service, prisma } = build({ env: { OWN_DOMAIN_SENDING_ENABLED: '' } });
    await expect(service.checkPending()).resolves.toEqual({ checked: 0, verified: 0 });
    expect(prisma.emailSenderDomain.findMany).not.toHaveBeenCalled();
  });

  it('checks the waiting domains of every workspace, and leaves failed ones for their owner to check', async () => {
    const row = (id: string, companyId: string, domain: string) => ({ id, companyId, domain, sesIdentity: domain, dkimTokens: TOKENS, dkimStatus: 'PENDING', verifiedForSending: false, sesRequestedAt: new Date() });
    const { service, ses, prisma, rows } = build({ rows: [row('d-1', 'co-1', 'acme.in'), row('d-2', 'co-2', 'beta.in')] });
    ses.get.mockImplementation(async (d: string) => (d === 'beta.in' ? pending({ verifiedForSending: true, dkimStatus: 'SUCCESS' }) : pending()));
    await expect(service.checkPending()).resolves.toEqual({ checked: 2, verified: 1 });
    expect(rows.map((r) => [r.companyId, r.verifiedForSending])).toEqual([['co-1', false], ['co-2', true]]);
    const where = (prisma.emailSenderDomain.findMany.mock.calls as unknown as [{ where: Row }][])[0][0].where;
    expect(where.sesIdentity).toEqual({ not: null });
    expect(JSON.stringify(where)).toContain('"dkimStatus":{"not":"FAILED"}');
  });
});

describe('SenderDomainSesService.disconnect', () => {
  const connected = { id: 'd-1', companyId: 'co-1', domain: 'acme.in', sesIdentity: 'acme.in', dkimTokens: TOKENS, verifiedForSending: true };

  it('removes the provider identity when nothing else holds it, and clears the domain', async () => {
    const { service, ses, rows, identities } = build({ rows: [{ ...connected }] });
    await expect(service.disconnect(owner(), 'acme.in')).resolves.toEqual({ disconnected: true });
    expect(ses.delete).toHaveBeenCalledWith('acme.in');
    expect(rows[0]).toMatchObject({ sesIdentity: null, dkimTokens: [], verifiedForSending: false });
    expect(identities).toContainEqual(expect.objectContaining({ data: { status: EmailSenderStatus.PENDING } }));
  });

  it('is for the owner', async () => {
    const { service, ses } = build({ rows: [{ ...connected }] });
    await expect(service.disconnect({ ...owner(), role: RoleName.ADMIN } as RequestUser, 'acme.in')).rejects.toBeInstanceOf(ForbiddenException);
    expect(ses.delete).not.toHaveBeenCalled();
  });

  it('keeps the domain connected when the provider cannot remove it, so nothing is half done', async () => {
    const { service, ses, rows } = build({ rows: [{ ...connected }] });
    ses.delete.mockRejectedValue(new Error('timeout'));
    await expect(service.disconnect(owner(), 'acme.in')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(rows[0].sesIdentity).toBe('acme.in');
  });

  it("never removes a platform domain's identity", async () => {
    const { service, ses } = build({ rows: [{ ...connected, domain: 'softdigitconsulting.com', sesIdentity: 'softdigitconsulting.com' }] });
    await service.disconnect(owner(), 'softdigitconsulting.com');
    expect(ses.delete).not.toHaveBeenCalled();
  });
});

describe('SenderDomainSesService.resolve (who may send as their own domain)', () => {
  const identity = (over: Row = {}) => ({
    id: 'i-1', email: 'sales@acme.in', displayName: 'Acme Sales', isPrimary: false, domain: { domain: 'acme.in' }, ...over,
  });
  const setup = (identities: Row[], extra: Parameters<typeof build>[0] = {}) => {
    const built = build(extra);
    built.prisma.emailSenderIdentity.findMany.mockResolvedValue(identities);
    return built;
  };

  it('only ever looks at domains the provider verified for this workspace', async () => {
    const { service, prisma } = setup([identity()]);
    await service.resolve('co-1');
    expect(prisma.emailSenderIdentity.findMany.mock.calls[0][0].where).toEqual({
      companyId: 'co-1',
      senderType: 'CUSTOM_DOMAIN',
      domain: { is: { companyId: 'co-1', sesIdentity: { not: null }, verifiedForSending: true } },
    });
  });

  it('sends as the address, replying to it, with the cap of the plan', async () => {
    const { service } = setup([identity()]);
    await expect(service.resolve('co-1')).resolves.toEqual({
      sender: expect.objectContaining({ mode: 'own_domain', senderId: 'i-1', companyId: 'co-1', fromEmail: 'sales@acme.in', fromName: 'Acme Sales', replyTo: 'sales@acme.in', dailyCap: 200 }),
    });
  });

  it('is nothing when the switch is off, or nothing is verified', async () => {
    await expect(setup([identity()], { env: { OWN_DOMAIN_SENDING_ENABLED: '' } }).service.resolve('co-1')).resolves.toBeNull();
    await expect(setup([]).service.resolve('co-1')).resolves.toBeNull();
  });

  it('does not send as an address on a subdomain or a look-alike of the verified domain', async () => {
    await expect(setup([identity({ email: 'a@mail.acme.in' }), identity({ id: 'i-2', email: 'a@acme.in.evil.test' })]).service.resolve('co-1')).resolves.toBeNull();
  });

  it('falls through to the next way of sending when the plan no longer includes it', async () => {
    const lapsed = setup([identity()], { company: { ...paidCompany, subscriptionStatus: SubscriptionStatus.EXPIRED } });
    await expect(lapsed.service.resolve('co-1')).resolves.toBeNull();
    const trial = setup([identity()], { company: { ...paidCompany, subscriptionPlan: SubscriptionPlan.TRIAL } });
    await expect(trial.service.resolve('co-1')).resolves.toBeNull();
  });

  it('refuses, rather than falls back, while the workspace is paused for bounces or spam', async () => {
    const { service, workspaceMail } = setup([identity()]);
    workspaceMail.relayPauseReason.mockResolvedValue('too many emails went to addresses that do not exist');
    await expect(service.resolve('co-1')).resolves.toEqual({ blockedKind: 'paused', blocked: expect.stringMatching(/paused/) });
  });

  it('prefers the primary address', async () => {
    const { service, prisma } = setup([identity({ id: 'i-9', isPrimary: true, email: 'accounts@acme.in' })]);
    const out = await service.resolve('co-1');
    expect(out?.sender?.senderId).toBe('i-9');
    expect(prisma.emailSenderIdentity.findMany.mock.calls[0][0].orderBy[0]).toEqual({ isPrimary: 'desc' });
  });
});
