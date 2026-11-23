import { makesLoop, selfAndAncestors, selfAndDescendants } from './tree';

// B2.2: All > Wholesale > (Retail chains, Distributors); All > Retail.
const nodes = [
  { id: 'all', parentId: null },
  { id: 'wholesale', parentId: 'all' },
  { id: 'chains', parentId: 'wholesale' },
  { id: 'distributors', parentId: 'wholesale' },
  { id: 'retail', parentId: 'all' },
];

describe('trees', () => {
  it('walks up, nearest first', () => {
    expect(selfAndAncestors('chains', nodes)).toEqual(['chains', 'wholesale', 'all']);
    expect(selfAndAncestors('all', nodes)).toEqual(['all']);
    expect(selfAndAncestors('missing', nodes)).toEqual([]);
  });

  it('walks down', () => {
    expect(selfAndDescendants('wholesale', nodes).sort()).toEqual(['chains', 'distributors', 'wholesale']);
    expect(selfAndDescendants('retail', nodes)).toEqual(['retail']);
  });

  it('refuses a parent that is the node or under it', () => {
    expect(makesLoop('wholesale', 'chains', nodes)).toBe(true);
    expect(makesLoop('wholesale', 'wholesale', nodes)).toBe(true);
    expect(makesLoop('chains', 'retail', nodes)).toBe(false);
    expect(makesLoop('chains', null, nodes)).toBe(false);
  });

  it('stops on a loop already in the data instead of spinning', () => {
    const broken = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect(selfAndAncestors('a', broken)).toEqual(['a', 'b']);
    expect(selfAndDescendants('a', broken).sort()).toEqual(['a', 'b']);
  });
});
