import { bySoLine } from './line-order';

describe('bySoLine', () => {
  const at = new Date('2026-12-01T10:00:00Z');
  const later = new Date('2026-12-01T10:05:00Z');

  it('orders by line number, whatever the creation time', () => {
    const lines = [
      { id: 'c', lineNo: 3, createdAt: at },
      { id: 'a', lineNo: 1, createdAt: later },
      { id: 'b', lineNo: 2, createdAt: at },
    ];
    expect([...lines].sort(bySoLine).map((l) => l.id)).toEqual(['a', 'b', 'c']);
  });

  it('puts lines without a number after numbered ones, then by creation time and id', () => {
    const lines = [
      { id: 'z', lineNo: null, createdAt: at },
      { id: 'y', lineNo: null, createdAt: at },
      { id: 'x', lineNo: null, createdAt: later },
      { id: 'n', lineNo: 1, createdAt: later },
    ];
    expect([...lines].sort(bySoLine).map((l) => l.id)).toEqual(['n', 'y', 'z', 'x']);
  });
});
