import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { afterLostShop, allowedShops, askedShop, choiceAfter, chosenWords, EVERY_SHOP, figuresShop, homeShop, isBoundToShops, isLostShop, looksAcross, narrowedTo, readChoice, shopForForm, shopHeader, shopKey, soleShop, workingShop } from './working-shop';

const shop = (id: string) => ({ id, shopNumber: id.toUpperCase(), shopName: `${id} shop` });
const SHOPS = [shop('main'), shop('town')];
const person = (more: object = {}) => ({ shopId: 'main', homeShopId: 'main', shops: SHOPS, ...more });
const owner = (more: object = {}) => person({ role: 'OWNER', ...more });
/** Somebody who is bound to shops. */
const seller = (more: object = {}) => person({ role: 'SALES', ...more });
const town = { shopId: 'town', across: false };

describe('the shops of a person', () => {
  it('are those of the sign-in, and for an older session the active ones of the company', () => {
    const listed = [{ ...shop('main'), isActive: true }, { ...shop('old'), isActive: false }];
    expect(allowedShops(person(), listed)).toBe(SHOPS);
    expect(allowedShops({ shopId: 'main' }, listed).map(({ id }) => id)).toEqual(['main']);
    expect([allowedShops(null), soleShop(SHOPS), soleShop([shop('main')])]).toEqual([[], '', 'main']);
  });
});

describe('the shop that somebody works in', () => {
  const working = (user: object, choice: { shopId: string; across: boolean } | null = null) => workingShop(user as never, choice, allowedShops(user as never));

  it('is the chosen one while it is still theirs, else the home shop, else the only one', () => {
    expect(working(person(), town)).toBe('town');
    expect(working(person(), { shopId: 'gone', across: false })).toBe('main');
    expect(working(person())).toBe('main');
    expect(working(person({ shopId: null, homeShopId: null }))).toBe('');
    expect(working(person({ shopId: null, homeShopId: null, shops: [shop('town')] }))).toBe('town');
  });

  it('is not a home shop that was closed', () => {
    expect(homeShop(person({ homeShopId: 'closed', shopId: 'closed' }), SHOPS)).toBe('');
    expect(homeShop({ shopId: 'town' }, SHOPS)).toBe('town');
  });
});

it('is another one on a page whose address names it, or every one, but never one that is not theirs', () => {
  expect([askedShop('town', SHOPS, 'main'), askedShop(EVERY_SHOP, SHOPS, 'main'), askedShop('gone', SHOPS, 'main'), askedShop(undefined, SHOPS, ''), askedShop('', SHOPS, 'main')]).toEqual(['town', '', 'main', '', 'main']);
});

describe('what the server is told', () => {
  it('is nothing until somebody has chosen another shop than their own', () => {
    expect([shopHeader(person(), null), shopHeader(person(), { shopId: 'main', across: false }), shopHeader(person(), town)]).toEqual([null, null, 'town']);
  });

  it('is nothing for an owner without a home shop, also when there is only one shop', () => {
    expect(shopHeader({ shopId: null, homeShopId: null, shops: [shop('main')] }, null)).toBeNull();
  });

  it('is nothing for a shop that was taken from them, nor while it is not known which are theirs', () => {
    expect([shopHeader(person(), { shopId: 'gone', across: false }), shopHeader({ shopId: 'main' }, town), shopHeader(null, town)]).toEqual([null, null, null]);
  });
});

it('keeps the keys of saved answers as they were while nothing is chosen', () => {
  expect([shopKey(person(), null), shopKey(person({ shopId: null }), null), shopKey(null, null)]).toEqual(['main', null, undefined]);
  expect(shopKey(person(), town)).toBe('town');
});

describe('a list that the server narrows to the shop of the request', () => {
  it('holds that one shop for somebody of the whole company', () => {
    expect([narrowedTo(owner(), null, SHOPS)?.id, narrowedTo(owner(), town, SHOPS)?.id]).toEqual(['main', 'town']);
  });

  it('holds every shop without a home shop, and for somebody who is bound to shops', () => {
    expect([narrowedTo(owner({ shopId: null, homeShopId: null }), null, SHOPS), narrowedTo(person({ role: 'SALES' }), town, SHOPS)]).toEqual([null, null]);
  });

  it('is not worth a word where there is only one shop', () => {
    expect([narrowedTo(owner(), null, [shop('main')]), narrowedTo(null, null, SHOPS)]).toEqual([null, null]);
  });

  it('knows the roles that the server binds to shops, and no other', () => {
    const server = readFileSync(path.resolve(__dirname, '../../../api/src/common/utils/shop-scope.ts'), 'utf8');
    const schema = readFileSync(path.resolve(__dirname, '../../../api/prisma/schema.prisma'), 'utf8');
    const named = [...(/SHOP_SCOPED_ROLES = new Set<RoleName>\(\[([^\]]*)\]/.exec(server)?.[1] ?? '').matchAll(/RoleName\.([A-Z_]+)/g)].map(([, role]) => role);
    const all = [...(/enum RoleName \{([^}]*)\}/.exec(schema)?.[1] ?? '').matchAll(/^\s+([A-Z_]+)\s*(?:\/\/.*)?$/gm)].map(([, role]) => role);
    expect(named.length).toBeGreaterThan(5);
    expect(all.length).toBeGreaterThan(named.length);
    expect(all.filter(isBoundToShops).sort()).toEqual([...named].sort());
  });
});

const everyShop = { shopId: 'main', across: true };

describe('whether the lists show every shop', () => {
  it('hangs on the role until somebody has chosen', () => {
    expect([looksAcross(owner(), null, SHOPS), looksAcross(seller(), null, SHOPS)]).toEqual([true, false]);
  });

  it('is then as they have chosen', () => {
    expect([looksAcross(owner(), town, SHOPS), looksAcross(seller(), town, SHOPS), looksAcross(seller(), everyShop, SHOPS)]).toEqual([false, false, true]);
  });

  it('is always so with one shop, without any, and while no shop is theirs to work in', () => {
    expect([looksAcross(seller(), { shopId: 'main', across: false }, [shop('main')]), looksAcross(seller(), null, [])]).toEqual([true, true]);
    expect(looksAcross(seller({ shopId: null, homeShopId: null }), null, SHOPS)).toBe(true);
  });
});

describe('the figures of Home', () => {
  it('are about every shop or the chosen one for somebody of the whole company', () => {
    expect([figuresShop(owner(), null, SHOPS), figuresShop(owner(), town, SHOPS), figuresShop(owner(), everyShop, SHOPS)]).toEqual(['', 'town', '']);
  });

  it('are about one shop for somebody who is bound to shops, whatever their lists show', () => {
    expect([figuresShop(seller(), null, SHOPS), figuresShop(seller(), town, SHOPS), figuresShop(seller(), { shopId: 'town', across: true }, SHOPS)]).toEqual(['main', 'town', 'town']);
  });

  it('are asked for as before where there is only one shop', () => {
    expect([figuresShop(seller(), null, [shop('main')]), figuresShop(owner(), null, [shop('main')])]).toEqual(['', '']);
  });
});

describe('the choice', () => {
  const named = { ...town, name: 'town shop' };

  it('leaves new documents where they went when somebody looks at all shops', () => {
    expect([choiceAfter('town', 'main', SHOPS), choiceAfter(EVERY_SHOP, 'town', SHOPS)]).toEqual([named, { ...named, across: true }]);
    // An owner without a home shop, who has never chosen one: no shop is named to the server then.
    const none = choiceAfter(EVERY_SHOP, '', SHOPS);
    expect([none, shopHeader(owner({ shopId: null, homeShopId: null }), none)]).toEqual([{ shopId: '', across: true }, null]);
  });

  it('is said in words', () => {
    expect([chosenWords(named), chosenWords({ ...named, across: true })]).toEqual(['Now in town shop', 'Now showing all shops']);
  });

  it('is read only as it was written', () => {
    expect([readChoice(JSON.stringify(town)), readChoice(JSON.stringify(named))]).toEqual([town, named]);
    for (const raw of [null, '', 'no json', '{}', '{"shopId":1,"across":true}', '"x"']) expect(readChoice(raw)).toBeNull();
  });
});

describe('a shop that was taken from somebody', () => {
  const gone = { shopId: 'gone', across: false, name: 'Gone shop' };

  it('leaves them in their home shop, and is said', () => {
    expect(afterLostShop(seller(), gone)).toEqual({ choice: { shopId: 'main', across: false, name: 'main shop' }, words: 'You can’t work in Gone shop any more. Now in main shop.' });
    expect(afterLostShop(seller(), { ...gone, across: true })).toEqual({ choice: { shopId: 'main', across: true, name: 'main shop' }, words: 'You can’t work in Gone shop any more. New documents go to main shop.' });
  });

  it('leaves an owner without a home shop with all of them, and is not said twice', () => {
    const nowhere = owner({ shopId: null, homeShopId: null });
    const after = afterLostShop(nowhere, gone);
    expect(after).toEqual({ choice: { shopId: '', across: true }, words: 'You can’t work in Gone shop any more. You see all your shops now.' });
    expect(afterLostShop(nowhere, after?.choice ?? null)).toBeNull();
  });

  it('is nothing while the shop is theirs, while it is not known which are, and without a choice', () => {
    expect([afterLostShop(seller(), town), afterLostShop({ shopId: 'main' }, gone), afterLostShop(seller(), null), afterLostShop(null, gone)]).toEqual([null, null, null, null]);
  });
});

describe('the shop of a form that makes something new', () => {
  const form = { shops: SHOPS, working: 'main', before: 'main', current: 'main', isFresh: true, isFixed: false };

  it('goes along with the person while nothing is in the form, also when it was not known at first', () => {
    expect(shopForForm({ ...form, working: 'town' })).toBe('town');
    expect(shopForForm({ ...form, before: '', current: '' })).toBe('main');
  });

  it('stays once something is in it, and where the person or a customer has set another one', () => {
    expect(shopForForm({ ...form, working: 'town', isFresh: false })).toBeNull();
    expect(shopForForm({ ...form, working: 'town', current: 'town', before: 'main' })).toBeNull();
    expect(shopForForm({ ...form, shops: [...SHOPS, shop('third')], working: 'town', current: 'third' })).toBeNull();
    expect(shopForForm({ ...form, working: 'town', isFixed: true })).toBeNull();
    expect(shopForForm(form)).toBeNull();
  });

  it('is taken out when they may not act in it any more', () => {
    expect(shopForForm({ ...form, current: 'gone', isFresh: false })).toBe('');
    expect([shopForForm({ ...form, current: 'gone', isFresh: false, isFixed: true }), shopForForm({ ...form, current: 'gone', isFresh: false, shops: [] })]).toEqual([null, null]);
  });

  it('is lost only once it is known which are theirs', () => {
    expect([isLostShop(SHOPS, 'gone'), isLostShop(SHOPS, 'town'), isLostShop(SHOPS, ''), isLostShop([], 'gone')]).toEqual([true, false, false, false]);
  });

  it('is the only one there is, whatever was kept', () => {
    const only = { ...form, shops: [shop('main')] };
    expect([shopForForm({ ...only, current: 'town', isFresh: false }), shopForForm({ ...only, current: '', isFixed: true }), shopForForm(only)]).toEqual(['main', 'main', null]);
  });
});
