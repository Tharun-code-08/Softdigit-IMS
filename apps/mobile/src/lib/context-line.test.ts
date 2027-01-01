import { describe, expect, it } from 'vitest';
import { companyName, contextLine, shopLabel } from './context-line';

const shops = [
  { id: 'a', shopName: 'Main' },
  { id: 'b', shopName: 'Branch' },
];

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

  it('names the shop that the lists show, and the only one there is', () => {
    expect(shopLabel(shops, '')).toBe('All shops');
    expect(shopLabel(shops, 'b')).toBe('Branch');
    expect(shopLabel([shops[0]], '')).toBe('Main');
  });

  it('says nothing that is not known', () => {
    expect([shopLabel([], ''), shopLabel(shops, 'gone')]).toEqual([null, null]);
  });

  it('joins what is known', () => {
    expect(contextLine('Sri Traders', 'Main')).toBe('Sri Traders · Main');
    expect(contextLine(null, 'Main')).toBe('Main');
    expect(contextLine(null, null)).toBe('');
  });
});
