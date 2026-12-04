import { AccountEmailsService } from './account-emails.service';
import { roleLabel } from '../../common/mail/account-email.template';

type Sent = { to: string; subject: string; text: string; html: string };

function setup(data: {
  users?: Record<string, { id: string; email: string; name: string | null }>;
  companies?: Record<string, { id: string; companyName: string }>;
  invite?: unknown;
  roles?: { id: string; name: string }[];
  membershipRole?: string | null;
  configured?: boolean;
  sendFails?: boolean;
}) {
  const sent: Sent[] = [];
  const prisma = {
    user: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => data.users?.[where.id] ?? null) },
    company: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => data.companies?.[where.id] ?? null) },
    userInvitation: { findUnique: jest.fn(async () => data.invite ?? null) },
    role: { findMany: jest.fn(async () => data.roles ?? []) },
    companyMembership: { findUnique: jest.fn(async () => (data.membershipRole ? { role: { name: data.membershipRole } } : null)) },
  };
  const mail = {
    isConfigured: () => data.configured ?? true,
    sendPlatformMail: jest.fn(async (m: Sent) => {
      if (data.sendFails) throw new Error('SES down');
      sent.push(m);
    }),
  };
  const config = { get: jest.fn().mockReturnValue('https://app.softdigitconsulting.com') };
  return { svc: new AccountEmailsService(prisma as never, mail as never, config as never), sent, mail };
}

const priya = { id: 'u1', email: 'priya@example.com', name: 'Priya' };
const arun = { id: 'u2', email: 'arun@example.com', name: 'Arun' };
const company = { id: 'c1', companyName: 'Ramraj Traders' };

describe('AccountEmailsService', () => {
  it('welcomes a Google sign-up with how to sign in', async () => {
    const { svc, sent } = setup({ users: { u1: priya } });
    await svc.welcome('u1', 'google');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'priya@example.com', subject: 'Welcome to SoftdigitIMS' });
    expect(sent[0].text).toContain('Google account');
  });

  it('tells the new member they joined and the inviter it was accepted', async () => {
    const { svc, sent } = setup({
      users: { u2: arun },
      invite: { role: { name: 'INVENTORY_MANAGER' }, invitedBy: { email: 'priya@example.com', name: 'Priya' }, shop: { company: { companyName: 'Ramraj Traders' } } },
    });
    await svc.invitationAccepted('inv1', 'u2', true);
    expect(sent.map((m) => [m.to, m.subject])).toEqual([
      ['arun@example.com', "You've joined Ramraj Traders on SoftdigitIMS"],
      ['priya@example.com', 'Arun joined Ramraj Traders – SoftdigitIMS'],
    ]);
    expect(sent[0].text).toContain('Inventory manager');
  });

  it('tells someone an administrator created their account, without the password', async () => {
    const { svc, sent } = setup({ users: { u1: priya, u2: arun }, companies: { c1: company }, membershipRole: 'SALES' });
    await svc.createdByAdmin('u2', 'u1', 'c1');
    expect(sent[0].to).toBe('arun@example.com');
    expect(sent[0].text).toContain('Priya created a SoftdigitIMS account for you at Ramraj Traders');
    expect(sent[0].text).toContain('Forgot password');
  });

  it('describes a role change with both roles', async () => {
    const { svc, sent } = setup({
      users: { u1: priya, u2: arun },
      companies: { c1: company },
      roles: [
        { id: 'r-old', name: 'SALES' },
        { id: 'r-new', name: 'ACCOUNTANT' },
      ],
    });
    await svc.membershipChanged('u2', 'c1', 'u1', { type: 'role', oldRoleId: 'r-old', newRoleId: 'r-new' });
    expect(sent[0].subject).toBe('Your role at Ramraj Traders changed – SoftdigitIMS');
    expect(sent[0].text).toContain('Sales');
    expect(sent[0].text).toContain('Accountant');
  });

  it.each([
    ['paused', 'Your access to Ramraj Traders was paused – SoftdigitIMS'],
    ['restored', 'Your access to Ramraj Traders is back – SoftdigitIMS'],
    ['removed', 'You were removed from Ramraj Traders – SoftdigitIMS'],
  ] as const)('sends the %s notice', async (type, subject) => {
    const { svc, sent } = setup({ users: { u1: priya, u2: arun }, companies: { c1: company } });
    await svc.membershipChanged('u2', 'c1', 'u1', { type });
    expect(sent[0]).toMatchObject({ to: 'arun@example.com', subject });
  });

  it('says nothing to someone who changed their own membership', async () => {
    const { svc, sent } = setup({ users: { u1: priya }, companies: { c1: company } });
    await svc.membershipChanged('u1', 'c1', 'u1', { type: 'paused' });
    expect(sent).toHaveLength(0);
  });

  it('never rejects when sending fails', async () => {
    const { svc } = setup({ users: { u1: priya }, sendFails: true });
    await expect(svc.welcome('u1', 'phone')).resolves.toBeUndefined();
  });
});

describe('roleLabel', () => {
  it('turns role keys into words', () => {
    expect(roleLabel('INVENTORY_MANAGER')).toBe('Inventory manager');
    expect(roleLabel(null)).toBeNull();
  });
});
