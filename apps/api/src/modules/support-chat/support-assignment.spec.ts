import { leastLoaded } from './support-sweep.jobs';

describe('leastLoaded', () => {
  it('picks the admin with the fewest open chats', () => {
    expect(leastLoaded([{ id: 'a', open: 4 }, { id: 'b', open: 1 }, { id: 'c', open: 2 }])).toBe('b');
  });

  it('breaks ties alphabetically, so a stable roster answers the same way every time', () => {
    expect(leastLoaded([{ id: 'zoe', open: 0 }, { id: 'adam', open: 0 }])).toBe('adam');
  });

  it('treats an unassigned-in-history admin as zero (they are simply absent from the counts)', () => {
    expect(leastLoaded([{ id: 'busy', open: 9 }, { id: 'new', open: 0 }])).toBe('new');
  });

  it('has nothing to pick from when the roster is empty', () => {
    expect(leastLoaded([])).toBeNull();
  });
});
