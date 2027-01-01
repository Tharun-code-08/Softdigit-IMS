import { expect, it } from 'vitest';
import { sortRows, type SortColumn } from './sort-rows';

type Row = { name: string; absent: number };
const columns: SortColumn<Row>[] = [{ key: 'name', label: 'Name', of: ({ name }) => name }, { key: 'absent', label: 'Absent', of: ({ absent }) => absent }];
const rows: Row[] = [{ name: 'Asha', absent: 1 }, { name: 'Meena', absent: 3 }, { name: 'Ravi', absent: 1 }];
const names = (by: string, isTurned = false) => sortRows(rows, columns, { by, isTurned }).map(({ name }) => name);

it('keeps the order of the server until somebody asks for another one', () => {
  expect([names(''), names('name'), names('nothing like it')]).toEqual([['Asha', 'Meena', 'Ravi'], ['Asha', 'Meena', 'Ravi'], ['Asha', 'Meena', 'Ravi']]);
  expect(names('name', true)).toEqual(['Ravi', 'Meena', 'Asha']);
});

it('has the largest number first, and those that are the same in their order', () => {
  expect(names('absent')).toEqual(['Meena', 'Asha', 'Ravi']);
  expect(names('absent', true)).toEqual(['Asha', 'Ravi', 'Meena']);
  expect(rows[0].name).toBe('Asha');
});
