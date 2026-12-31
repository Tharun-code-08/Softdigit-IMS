import { describe, expect, it } from 'vitest';
import { DEFAULT_MENU, loadMenu, menuItemProblem, menuLineName, saveMenu } from './canteen-menu';

const memory = () => {
  const store = new Map<string, string>();
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
};

describe('canteen menu', () => {
  it('starts with the 15 items from the price board and note, at the executive price', () => {
    expect(DEFAULT_MENU).toHaveLength(15);
    expect(DEFAULT_MENU.find((i) => i.id === 'meals')).toMatchObject({ name: 'Meals', portion: '550 g', price: 37.1 });
    expect(DEFAULT_MENU.find((i) => i.id === 'packed-rice')).toMatchObject({ price: 24.87, portion: '350 g' });
  });

  const vadai = (price: number) => [{ id: 'x', name: 'Vadai', portion: '', price }];

  it('keeps a changed menu per branch, and falls back to the default on bad data', () => {
    const storage = memory();
    saveMenu({ companyId: 'c1', shopId: 's1' }, vadai(8.5), storage);
    expect(loadMenu({ companyId: 'c1', shopId: 's1' }, storage)).toEqual(vadai(8.5));
    expect(loadMenu({ companyId: 'c1', shopId: 's2' }, storage)).toEqual(DEFAULT_MENU);
    expect(loadMenu({ companyId: 'c2', shopId: 's1' }, storage)).toEqual(DEFAULT_MENU);
    storage.setItem('pos-canteen-menu:c3:s1', '{not json');
    expect(loadMenu({ companyId: 'c3', shopId: 's1' }, storage)).toHaveLength(15);
  });

  it('starts each branch from the menu the company had before, then keeps them apart', () => {
    const storage = memory();
    storage.setItem('pos-canteen-menu:c1', JSON.stringify(vadai(8.5)));
    expect(loadMenu({ companyId: 'c1', shopId: 's1' }, storage)).toEqual(vadai(8.5));
    saveMenu({ companyId: 'c1', shopId: 's1' }, vadai(12), storage);
    expect(loadMenu({ companyId: 'c1', shopId: 's1' }, storage)).toEqual(vadai(12));
    expect(loadMenu({ companyId: 'c1', shopId: 's2' }, storage)).toEqual(vadai(8.5));
  });

  it('keeps a menu edited with no branch out of every branch', () => {
    const storage = memory();
    saveMenu({ companyId: 'c1', shopId: null }, vadai(12), storage);
    expect(loadMenu({ companyId: 'c1', shopId: null }, storage)).toEqual(vadai(12));
    expect(loadMenu({ companyId: 'c1', shopId: 's1' }, storage)).toEqual(DEFAULT_MENU);
  });

  it('names a line with its portion and checks a new item', () => {
    expect(menuLineName({ name: 'Tea', portion: '140 ml' })).toBe('Tea (140 ml)');
    expect(menuLineName({ name: 'Annadhanam', portion: '' })).toBe('Annadhanam');
    expect(menuItemProblem('', '5')).toBe('Enter the item name');
    expect(menuItemProblem('Vadai', '')).toBe('Enter the price');
    expect(menuItemProblem('Vadai', '-1')).toBe('Enter the price');
    expect(menuItemProblem('Vadai', '8.5')).toBeNull();
  });
});
