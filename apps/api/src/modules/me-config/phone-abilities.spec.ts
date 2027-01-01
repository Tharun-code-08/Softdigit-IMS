import { RoleName, SubscriptionPlan } from '@prisma/client';
import { MODULE_KEYS } from '../../common/config/module-registry';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { MeConfigService, type MePlan } from './me-config.service';

let mockNames: string[] = [];
jest.mock('./phone-abilities', () => ({
  get PHONE_ABILITIES() {
    return mockNames;
  },
}));

const owner = { id: 'u1', role: RoleName.OWNER, permissions: [], companyId: 'c1', shopId: null } as unknown as RequestUser;
const plan: MePlan = { name: 'Growth', priceVersion: '2027', state: 'active', reason: null, validUntil: null };

function service() {
  const prisma = {
    company: { findUnique: jest.fn().mockResolvedValue({ subscriptionPlan: SubscriptionPlan.PLUS, regionalSettings: null, featureGrants: [] }) },
    companySetting: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const modules = Object.fromEntries(MODULE_KEYS.map((key) => [key, { enabled: true, config: { mandatoryFields: [], hiddenFields: [] } }]));
  const resolver = { resolve: jest.fn().mockResolvedValue({ version: 0, modules, customFields: {} }) };
  const registry = { isUsable: jest.fn().mockReturnValue(true) };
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

  it('changes the tag of the phone’s answer, and of no other', async () => {
    const [phone, website] = [await forPhone(plan), await forWebsite()];
    mockNames = ['first-thing', 'second-thing', 'third-thing'];
    expect((await forPhone(plan)).etag).not.toBe(phone.etag);
    expect((await forWebsite()).etag).toBe(website.etag);
  });
});

describe('the list of names', () => {
  const { PHONE_ABILITIES: names } = jest.requireActual<typeof import('./phone-abilities')>('./phone-abilities');

  it('has each name once, in small letters with dashes, in the order of the alphabet', () => {
    expect(names.filter((name) => !/^[a-z]+(-[a-z]+)*$/.test(name))).toEqual([]);
    expect([...names]).toEqual([...new Set(names)].sort());
  });
});
