import { afterEach, describe, expect, it } from 'vitest';
import type { AuthUser } from '@/store/authStore';
import { applyWorkingShop, readWorkingShop, workingShopHeader, writeWorkingShop } from './working-shop';

// B6.1b: the working shop is a default for forms and lists, chosen from the shops a person may act in.

const user = (overrides: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u1',
  email: 's@example.com',
  name: 'Sam',
  role: 'SALES',
  shopId: 'a-1',
  companyId: 'A',
  permissions: [],
  shops: [
    { id: 'a-1', shopNumber: 'A1', shopName: 'Home' },
    { id: 'a-2', shopNumber: 'A2', shopName: 'Second' },
  ],
  ...overrides,
});

afterEach(() => window.localStorage.clear());

describe('working shop', () => {
  it('starts in the home shop and sends no header', () => {
    const u = applyWorkingShop(user());
    expect(u).toMatchObject({ shopId: 'a-1', homeShopId: 'a-1' });
    expect(workingShopHeader(u)).toBeNull();
  });

  it('uses a chosen shop that is still theirs, and sends it as X-Shop-Id', () => {
    writeWorkingShop('u1', 'A', 'a-2');
    expect(readWorkingShop('u1', 'A')).toBe('a-2');
    const u = applyWorkingShop(user());
    expect(u).toMatchObject({ shopId: 'a-2', homeShopId: 'a-1' });
    expect(workingShopHeader(u)).toBe('a-2');
  });

  it('falls back to the home shop when the chosen one is no longer theirs', () => {
    writeWorkingShop('u1', 'A', 'a-9');
    expect(applyWorkingShop(user())).toMatchObject({ shopId: 'a-1', homeShopId: 'a-1' });
  });

  it('keeps the home shop when a later response already carries the working shop', () => {
    writeWorkingShop('u1', 'A', 'a-2');
    const once = applyWorkingShop(user());
    expect(applyWorkingShop(once)).toMatchObject({ shopId: 'a-2', homeShopId: 'a-1' });
  });

  it('is kept per company', () => {
    writeWorkingShop('u1', 'A', 'a-2');
    expect(readWorkingShop('u1', 'B')).toBeNull();
  });
});
