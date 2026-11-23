import { describe, expect, it } from 'vitest';
import { assignableOptions, flattenTree, pathOf, selfAndBelow } from './crm-tree';

// All customers > Wholesale > (Retail chains, Distributors); All customers > Walk-in (off).
const nodes = [
  { id: 'all', name: 'All customers', parentId: null, isGroup: true, isActive: true },
  { id: 'wholesale', name: 'Wholesale', parentId: 'all', isGroup: true, isActive: true },
  { id: 'distributors', name: 'Distributors', parentId: 'wholesale', isGroup: false, isActive: true },
  { id: 'chains', name: 'Retail chains', parentId: 'wholesale', isGroup: false, isActive: true },
  { id: 'walk-in', name: 'Walk-in', parentId: 'all', isGroup: false, isActive: false },
];

describe('crm trees', () => {
  it('names a node by its place in the tree', () => {
    expect(pathOf('chains', nodes)).toBe('All customers › Wholesale › Retail chains');
    expect(pathOf(null, nodes)).toBe('');
  });

  it('lists each folder followed by what it holds, by name, with depths', () => {
    expect(flattenTree(nodes).map(({ node, depth }) => `${depth}:${node.id}`)).toEqual(['0:all', '1:walk-in', '1:wholesale', '2:distributors', '2:chains']);
  });

  it('knows what a folder holds, so it never moves inside itself', () => {
    expect([...selfAndBelow('wholesale', nodes)].sort()).toEqual(['chains', 'distributors', 'wholesale']);
  });

  it('offers customers only active nodes that are not folders', () => {
    expect(assignableOptions(nodes)).toEqual([
      { id: 'distributors', label: 'All customers › Wholesale › Distributors' },
      { id: 'chains', label: 'All customers › Wholesale › Retail chains' },
    ]);
  });
});
