import { describe, expect, it } from 'vitest';
import { chartTree, type GlAccount } from './use-accounting-status';

const account = (id: string, code: string, parentId: string | null, isGroup = false): GlAccount => ({
  id,
  code,
  name: `Account ${code}`,
  parentId,
  rootType: 'ASSET',
  accountType: null,
  isGroup,
  isFrozen: false,
  isActive: true,
  templateKey: null,
});

describe('chartTree', () => {
  it('lists each account before its children, in numeric code order, with its depth', () => {
    const rows = chartTree([
      account('c', '1110', 'b', true),
      account('a', '1000', null, true),
      account('e', '1112', 'c'),
      account('d', '1111', 'c'),
      account('b', '1100', 'a', true),
      account('f', '1200', 'a', true),
      account('g', '900', null, true),
    ]);
    expect(rows.map((r) => [r.account.code, r.depth])).toEqual([
      ['900', 0],
      ['1000', 0],
      ['1100', 1],
      ['1110', 2],
      ['1111', 3],
      ['1112', 3],
      ['1200', 1],
    ]);
  });
});
