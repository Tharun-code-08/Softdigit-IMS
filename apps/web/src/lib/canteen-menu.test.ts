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

  it('keeps a changed menu per company, and falls back to the default on bad data', () => {
    const storage = memory();
    saveMenu('c1', [{ id: 'x', name: 'Vadai', portion: '', price: 8.5 }], storage);
    expect(loadMenu('c1', storage)).toEqual([{ id: 'x', name: 'Vadai', portion: '', price: 8.5 }]);
    expect(loadMenu('c2', storage)).toHaveLength(15);
    storage.setItem('pos-canteen-menu:c3', '{not json');
    expect(loadMenu('c3', storage)).toHaveLength(15);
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
