import { itemsHeading, itemsRouting, itemsScreenId, itemsScreenIds, itemsScreenNumber, MAX_ITEM_SCREENS, nextActions, pickTyped } from './item-chain';

describe('the chain of item screens', () => {
  it('names the screens ITEMS, ITEMS_2, ITEMS_3 …', () => {
    expect(itemsScreenId(1)).toBe('ITEMS');
    expect(itemsScreenId(2)).toBe('ITEMS_2');
    expect(itemsScreenIds(3)).toEqual(['ITEMS', 'ITEMS_2', 'ITEMS_3']);
    expect(itemsScreenIds()).toHaveLength(MAX_ITEM_SCREENS);
  });

  it('routes only forward: each screen to the next one or the review, the last only to the review, none to itself', () => {
    const routes = itemsRouting('REVIEW', 3);
    expect(routes).toEqual({ ITEMS: ['ITEMS_2', 'REVIEW'], ITEMS_2: ['ITEMS_3', 'REVIEW'], ITEMS_3: ['REVIEW'] });
    const ids = itemsScreenIds(MAX_ITEM_SCREENS);
    for (const [from, to] of Object.entries(itemsRouting('REVIEW'))) {
      expect(to.length).toBeLessThanOrEqual(10);
      expect(to).not.toContain(from);
      for (const next of to.filter((t) => t !== 'REVIEW')) expect(ids.indexOf(next)).toBeGreaterThan(ids.indexOf(from));
    }
  });

  it('reads the screen number the phone sends, and falls back to the first for anything else', () => {
    expect(itemsScreenNumber('3')).toBe(3);
    expect(itemsScreenNumber(4)).toBe(4);
    expect(itemsScreenNumber('ITEMS')).toBe(1);
    expect(itemsScreenNumber('ITEMS_7')).toBe(7);
    for (const odd of [undefined, null, '', '0', '-2', '99', 'ITEMS_0', 'ITEMS_99', 'ITEMS_x', '2; drop', {}, 1.5]) expect(itemsScreenNumber(odd)).toBe(1);
  });

  it('offers going on to another item only until the last item screen', () => {
    expect(nextActions(1).map((a) => a.id)).toEqual(['add', 'review']);
    expect(nextActions(MAX_ITEM_SCREENS - 1).map((a) => a.id)).toEqual(['add', 'review']);
    expect(nextActions(MAX_ITEM_SCREENS).map((a) => a.id)).toEqual(['review']);
    for (const a of nextActions(1)) expect(a.title.length).toBeLessThanOrEqual(30);
  });

  it('heads each screen, saying which is the last', () => {
    expect(itemsHeading(1)).toBe('Item 1');
    expect(itemsHeading(MAX_ITEM_SCREENS)).toBe(`Last item (${MAX_ITEM_SCREENS} of ${MAX_ITEM_SCREENS})`);
  });
});

describe('what a typed code or name stands for', () => {
  const rows = [{ id: 'a', code: 'ELEC0015', label: 'ELEC0015 Distribution Board 12 Way' }, { id: 'b', code: 'ELEC0150', label: 'ELEC0150 Board cover' }];

  it('takes a code that is exactly right, even when other products also match', () => {
    expect(pickTyped('elec0015', rows)).toEqual({ id: 'a' });
  });

  it('takes a single match', () => {
    expect(pickTyped('cover', [rows[1]!])).toEqual({ id: 'b' });
  });

  it('says so when nothing matches', () => {
    expect(pickTyped('zzz', [])).toEqual({ problem: 'No product matches “zzz”. Check the spelling, or choose from the list.' });
  });

  it('lists a few of the matches when there are several, and asks for the full code', () => {
    const res = pickTyped('board', rows);
    expect(res).toEqual({ problem: '2 products match “board”: ELEC0015 Distribution Board 12 Way; ELEC0150 Board cover. Type the full code.' });
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `${i}`, code: `P${i}`, label: `P${i} item` }));
    expect((pickTyped('item', many) as { problem: string }).problem).toMatch(/^Many products match “item”: P0 item; P1 item; P2 item; P3 item\./);
  });
});
