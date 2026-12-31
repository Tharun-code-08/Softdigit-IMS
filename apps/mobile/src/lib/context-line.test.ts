import { describe, expect, it } from 'vitest';
import { ALL_SHOPS, companyName, contextLine, shopLabel } from './context-line';

const shops = [
  { id: 'a', shopName: 'Main', isActive: true },
  { id: 'b', shopName: 'Branch', isActive: true },
];
const owner = { role: 'OWNER', shopId: null, shop: null };

describe('the company and shop line', () => {
  it('names the company being worked in', () => {
    const workspaces = [
      { companyId: '1', companyName: 'Old Co', role: 'ADMIN', active: false },
      { companyId: '2', companyName: 'Sri Traders', role: 'ADMIN', active: true },
    ];
    expect(companyName({ companyId: '2', workspaces })).toBe('Sri Traders');
    expect(companyName({ companyId: null, workspaces })).toBe('Sri Traders');
    expect(companyName({ companyId: '2' })).toBeNull();
  });

  it('names the shop the screen shows', () => {
    expect(shopLabel(owner, shops)).toBe(ALL_SHOPS);
    expect(shopLabel(owner, shops, 'b')).toBe('Branch');
    expect(shopLabel(owner, [shops[0]])).toBe('Main');
    expect(shopLabel(owner, [])).toBeNull();
    expect(shopLabel({ role: 'SHOP_USER', shopId: 'b', shop: null }, shops)).toBe('Branch');
  });

  it('joins what is known', () => {
    expect(contextLine('Sri Traders', 'Main')).toBe('Sri Traders · Main');
    expect(contextLine(null, 'Main')).toBe('Main');
    expect(contextLine(null, null)).toBe('');
  });
});
