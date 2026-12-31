import { describe, expect, it } from 'vitest';
import { DEFAULT_MENU, localMenu, menuItemProblem, menuLineName } from './canteen-menu';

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
  const place = (companyId: string, shopId: string) => ({ companyId, shopId });

  it('reads the menu this browser kept for the branch, and falls back to the default on bad data', () => {
    const storage = memory();
    storage.setItem('pos-canteen-menu:c1:s1', JSON.stringify(vadai(8.5)));
    expect(localMenu(place('c1', 's1'), storage)).toEqual(vadai(8.5));
    expect(localMenu(place('c1', 's2'), storage)).toEqual(DEFAULT_MENU);
    expect(localMenu(place('c2', 's1'), storage)).toEqual(DEFAULT_MENU);
    storage.setItem('pos-canteen-menu:c3:s1', '{not json');
    expect(localMenu(place('c3', 's1'), storage)).toHaveLength(15);
  });

  it('reads the menu the company had before branches had their own, unless the branch has one', () => {
    const storage = memory();
    storage.setItem('pos-canteen-menu:c1', JSON.stringify(vadai(8.5)));
    storage.setItem('pos-canteen-menu:c1:s1', JSON.stringify(vadai(12)));
    expect(localMenu(place('c1', 's1'), storage)).toEqual(vadai(12));
    expect(localMenu(place('c1', 's2'), storage)).toEqual(vadai(8.5));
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
