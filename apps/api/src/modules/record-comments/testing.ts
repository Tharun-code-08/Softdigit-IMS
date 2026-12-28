import type { RequestUser } from '../../common/types/request-user';

/** A signed-in person of company co1, which has stores s1 and s2. */
export const person = (over: Partial<RequestUser> = {}): RequestUser => ({
  id: 'u1',
  email: 'u1@example.test',
  role: 'OWNER',
  shopId: null,
  companyId: 'co1',
  tenantShopIds: ['s1', 's2'],
  permissions: [],
  ...over,
});
