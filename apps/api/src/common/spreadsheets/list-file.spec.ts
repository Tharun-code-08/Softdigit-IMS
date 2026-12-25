import { readHeader } from './list-file';

describe('the header of a list', () => {
  it.each([["Father's leave", 'Father’s leave'], ['Father’s leave', "FATHER'S  leave"], ["Father's leave", "Father's leave"]])('finds the column %s when %s is typed', (column, typed) => {
    const { columnOf, problems } = readHeader([[{ kind: 'text', text: typed }]], [column], [column]);
    expect([[...columnOf], problems]).toEqual([[[column, 0]], []]);
  });
});
