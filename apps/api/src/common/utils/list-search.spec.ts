import { Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { customersByPhone, phoneDigits, searchTerm, suppliersByPhone } from './list-search';

const user = (overrides: Partial<RequestUser> = {}): RequestUser => ({
  id: 'u1',
  email: 'a@example.com',
  role: RoleName.ADMIN,
  shopId: null,
  companyId: 'co-1',
  tenantShopIds: ['s1', 's2'],
  permissions: [],
  ...overrides,
});

describe('searching a list', () => {
  it('reads a search text, and nothing from an empty or odd one', () => {
    expect(searchTerm('  QT-0001 ')).toBe('QT-0001');
    expect(searchTerm('   ')).toBeUndefined();
    expect(searchTerm(undefined)).toBeUndefined();
    expect(searchTerm(['a', 'b'])).toBeUndefined();
    expect(searchTerm('x'.repeat(300))).toHaveLength(100);
  });

  it('takes a text for a phone number only when it can be nothing else', () => {
    expect(phoneDigits('98765 43210')).toBe('9876543210');
    expect(phoneDigits('+91 (98765) 43-210')).toBe('9876543210');
    expect(phoneDigits('09876543210')).toBe('9876543210');
    expect(phoneDigits('4321')).toBe('4321');
    expect(phoneDigits('432')).toBeNull();
    expect(phoneDigits('INV-4321')).toBeNull();
    expect(phoneDigits('')).toBeNull();
    expect(phoneDigits(undefined)).toBeNull();
  });

  it('asks the database only for a phone number', async () => {
    const db = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'c1' }]) };
    await expect(customersByPhone(db, user(), 'Anand')).resolves.toEqual([]);
    await expect(suppliersByPhone(db, user(), 'Anand')).resolves.toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();

    await expect(customersByPhone(db, user(), '98765 43210')).resolves.toEqual(['c1']);
    await expect(suppliersByPhone(db, user(), '98765 43210')).resolves.toEqual(['c1']);
    const [customers, suppliers] = db.$queryRaw.mock.calls.map(([query]) => query as Prisma.Sql);
    // Digits are compared with digits, and travel as a value.
    expect(customers.strings.join('?')).toContain("regexp_replace(c.phone, '[^0-9]', '', 'g') LIKE ?");
    expect(customers.values).toEqual(['co-1', '%9876543210%', 1000]);
    expect(suppliers.values).toEqual(['co-1', '%9876543210%', 1000]);
  });

  it("keeps somebody bound to their shops to those shops' customers", async () => {
    const db = { $queryRaw: jest.fn().mockResolvedValue([]) };
    await customersByPhone(db, user({ role: RoleName.SALES, shopId: 's1', accessibleShopIds: ['s1'] }), '9876543210');
    expect((db.$queryRaw.mock.calls[0][0] as Prisma.Sql).values).toEqual(['co-1', ['s1'], '%9876543210%', 1000]);
  });

  it('finds nobody without a company', async () => {
    const db = { $queryRaw: jest.fn() };
    await expect(customersByPhone(db, user({ companyId: null }), '9876543210')).resolves.toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});
