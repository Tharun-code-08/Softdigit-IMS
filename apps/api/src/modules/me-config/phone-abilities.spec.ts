import { RoleName, SubscriptionPlan } from '@prisma/client';
import { MODULE_KEYS, type ModuleKey } from '../../common/config/module-registry';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { MeConfigService, type MePlan } from './me-config.service';

let mockNames: string[] = [];
/** Modules this person lacks the right to, although they are on. */
let closed: ModuleKey[] = [];
jest.mock('./phone-abilities', () => ({
  get PHONE_ABILITIES() {
    return mockNames;
  },
  RESTORE_SIGN_IN: 'restore-sign-in',
}));

const owner = { id: 'u1', role: RoleName.OWNER, permissions: [], companyId: 'c1', shopId: null } as unknown as RequestUser;
const plan: MePlan = { name: 'Growth', priceVersion: '2027', state: 'active', reason: null, validUntil: null, has: [] };

function service(off: ModuleKey[] = []) {
  const prisma = {
    company: { findUnique: jest.fn().mockResolvedValue({ subscriptionPlan: SubscriptionPlan.PLUS, regionalSettings: null, featureGrants: [] }) },
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const modules = Object.fromEntries(MODULE_KEYS.map((key) => [key, { enabled: !off.includes(key), config: { mandatoryFields: [], hiddenFields: [] } }]));
  const resolver = { resolve: jest.fn().mockResolvedValue({ version: 0, modules, customFields: {} }) };
  const registry = { isUsable: jest.fn((key: ModuleKey) => !off.includes(key) && !closed.includes(key)) };
  const preferences = { get: jest.fn().mockResolvedValue({}), getRegional: jest.fn().mockResolvedValue({}) };
  const extensions = { sidebarLinks: jest.fn().mockResolvedValue([]) };
  return new MeConfigService(prisma as never, resolver as never, registry as never, preferences as never, extensions as never, {} as never, {} as never);
}

const asCompany = <T>(work: () => T) => TenantContext.run({ companyId: 'c1', inRLSTx: false, systemAccess: false }, work);
const forPhone = (withPlan?: MePlan) => asCompany(() => service().build(owner, [], withPlan));
const forWebsite = () => asCompany(() => service().build(owner));

describe('what the server can do, in /me/config', () => {
  beforeEach(() => {
    mockNames = ['first-thing', 'second-thing'];
  });

  it('is named to the phone app, also when its plan is not known', async () => {
    expect((await forPhone(plan)).body.serverCan).toEqual(['first-thing', 'second-thing']);
    expect((await forPhone()).body.serverCan).toEqual(['first-thing', 'second-thing']);
  });

  it('is an empty list when there is nothing to name: no list at all means an older server', async () => {
    mockNames = [];
    expect((await forPhone(plan)).body.serverCan).toEqual([]);
  });

  it('is not sent to anybody else', async () => {
    expect((await forWebsite()).body).not.toHaveProperty('serverCan');
  });

  it('names the sign-in that comes back on a new phone only while the certificates of the app are set', async () => {
    const before = process.env.MOBILE_APP_CERTS;
    try {
      process.env.MOBILE_APP_CERTS = Array.from({ length: 32 }, () => '1F').join(':');
      expect((await forPhone(plan)).body.serverCan).toEqual(['first-thing', 'second-thing', 'restore-sign-in']);
      process.env.MOBILE_APP_CERTS = '';
      expect((await forPhone(plan)).body.serverCan).toEqual(['first-thing', 'second-thing']);
    } finally {
      if (before === undefined) delete process.env.MOBILE_APP_CERTS;
      else process.env.MOBILE_APP_CERTS = before;
    }
  });

  it('changes the tag of the phone’s answer, and of no other', async () => {
    const [phone, website] = [await forPhone(plan), await forWebsite()];
    mockNames = ['first-thing', 'second-thing', 'third-thing'];
    expect((await forPhone(plan)).etag).not.toBe(phone.etag);
    expect((await forWebsite()).etag).toBe(website.etag);
  });
});

describe('whether the sign-in may change logins, in /me/config', () => {
  const answer = (may?: boolean) => asCompany(() => service().build(owner, [], plan, may));

  it('is in the answer only when it is known, also when it is no', async () => {
    expect((await answer(false)).body.mayChangeLogins).toBe(false);
    expect((await answer(true)).body.mayChangeLogins).toBe(true);
    expect((await answer()).body).not.toHaveProperty('mayChangeLogins');
    expect((await answer(false)).etag).not.toBe((await answer(true)).etag);
  });
});

describe('whether a GSTIN can be looked up, in /me/config', () => {
  const answer = async (portal: boolean | undefined, off: ModuleKey[] = [], ofPlan: MePlan | undefined = plan) => (await asCompany(() => service(off).build(owner, [], ofPlan, undefined, portal))).body;
  afterEach(() => {
    closed = [];
  });

  it('is there when it can, and absent when it cannot', async () => {
    expect((await answer(true)).gstPortal).toBe(true);
    for (const portal of [false, undefined]) expect(await answer(portal)).not.toHaveProperty('gstPortal');
  });

  it('is absent while GST & TDS is off, but not because this person may not open its pages', async () => {
    expect(await answer(true, ['compliance'])).not.toHaveProperty('gstPortal');
    closed = ['compliance'];
    expect((await answer(true)).gstPortal).toBe(true);
  });

  it('is absent once the plan has ended, when the look-up is refused like everything that is sent', async () => {
    expect(await answer(true, [], { ...plan, state: 'read_only', reason: 'PLAN_ENDED' })).not.toHaveProperty('gstPortal');
  });
});

describe('the list of names', () => {
  const { PHONE_ABILITIES: names, RESTORE_SIGN_IN } = jest.requireActual<typeof import('./phone-abilities')>('./phone-abilities');

  it('has each name once, in small letters with dashes, in the order of the alphabet', () => {
    expect(names.filter((name) => !/^[a-z]+(-[a-z]+)*$/.test(name))).toEqual([]);
    expect([...names]).toEqual([...new Set(names)].sort());
  });

  it('does not hold the one that depends on a setting', () => {
    expect(RESTORE_SIGN_IN).toBe('restore-sign-in');
    expect(names).not.toContain(RESTORE_SIGN_IN);
  });
});
