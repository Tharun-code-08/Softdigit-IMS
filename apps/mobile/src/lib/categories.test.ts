import { describe, expect, it } from 'vitest';
import { freeCategoryCode, sameCategory, toCategories } from './categories';

const LIST = toCategories([{ id: 'c1', name: 'Grocery', code: 'GROC', defaultHsnCode: '10063010' }, { id: 'c2', name: 'Others', code: 'CAT' }, { id: 'c3', name: '' }, null]);

describe('the categories', () => {
  it('are read with their usual HSN code, and nonsense is none', () => {
    expect(LIST).toEqual([{ id: 'c1', name: 'Grocery', code: 'GROC', defaultHsnCode: '10063010' }, { id: 'c2', name: 'Others', code: 'CAT', defaultHsnCode: null }]);
    expect(toCategories({ message: 'no' })).toEqual([]);
  });

  it('are found whatever way the name is written', () => {
    expect(sameCategory(LIST, ' grocery ')?.id).toBe('c1');
    expect(sameCategory(LIST, 'Groceries')).toBeUndefined();
  });

  it('get a code of their own, also with a name in another script', () => {
    expect(freeCategoryCode(LIST, 'Groceries')).toBe('GROCERIE');
    expect(freeCategoryCode(LIST, 'மளிகை')).toBe('CAT2');
    expect(freeCategoryCode([...LIST, { id: 'c4', name: 'x', code: 'cat2', defaultHsnCode: null }], 'पेय')).toBe('CAT3');
  });
});
