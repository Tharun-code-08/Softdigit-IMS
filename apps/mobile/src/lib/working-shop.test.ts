import { describe, expect, it } from 'vitest';
import { allowedShops, choiceAfter, homeShop, looksAcross, readChoice, shopHeader, shopKey, soleShop, workingShop } from './working-shop';

const shop = (id: string) => ({ id, shopNumber: id.toUpperCase(), shopName: `${id} shop` });
const SHOPS = [shop('main'), shop('town')];
const person = (more: object = {}) => ({ shopId: 'main', homeShopId: 'main', shops: SHOPS, ...more });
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

it('looks at every shop for now, whatever is kept', () => {
  expect([looksAcross(person(), null), looksAcross(person(), town)]).toEqual([true, true]);
});

describe('the choice', () => {
  it('leaves new documents where they went when somebody looks at all shops', () => {
    expect([choiceAfter('town', 'main'), choiceAfter('ALL', 'town')]).toEqual([town, { shopId: 'town', across: true }]);
  });

  it('is read only as it was written', () => {
    expect(readChoice(JSON.stringify(town))).toEqual(town);
    for (const raw of [null, '', 'no json', '{}', '{"shopId":1,"across":true}', '"x"']) expect(readChoice(raw)).toBeNull();
  });
});
