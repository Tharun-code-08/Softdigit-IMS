import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addProblems, addRequest, addStart, amountBox, bandTexts, checkedText, confirmProblems, confirmRequest, confirmStart, hasName, kindsToAdd, PLACE_WORDS, placeText, removeRequest, shopFacts, shopProblems, shopRequest, shopStart, sourceText, STATE_OPTIONS,
  withHalfYear, type LocalBodies, type LocalBody, type ShopWithPlace,
} from './pay-places';

const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src', file), 'utf8').replace(/\r/g, '');
const LAW = [0, 135, 315, 690, 1025, 1250];
const older = { from: '2026-04-01', amounts: [0, 100, 200, 300, 400, 500], document: 'Notice', documentDate: '2024-12-30', by: 'Meena Iyer', at: '2026-04-02T05:00:00.000Z' };
const place = (more: Partial<LocalBody> = {}): LocalBody => ({ id: 'p1', name: 'Madurai', kind: 'TOWN', startAmounts: LAW, cutMonths: [8, 1], confirmed: [], ...more });
const shop = (more: Partial<ShopWithPlace> = {}): ShopWithPlace => ({ id: 's1', name: 'T. Nagar', people: 3, isActive: true, state: null, localBodyId: null, ...more });
const bodies: LocalBodies = { version: 7, upTo: [21000, 30000, 45000, 60000, 75000], halfYears: ['2027-04-01', '2026-10-01', '2026-04-01'], places: [place()], shops: [shop()] };

it('professional tax has the words of the website', () => {
  const text = ['PlacesCard.tsx', 'PlaceDialogs.tsx', 'setup-text.ts'].map((file) => website(`features/hr/payroll/setup/${file}`)).join('\n');
  const { done, outside, ...words } = PLACE_WORDS;
  const wrong = [addProblems(addStart(bodies)), shopProblems(shopStart(shop(), bodies)), confirmProblems({ ...confirmStart(place({ startAmounts: null }), bodies, '2027-01'), amount1: '5', amount2: '4' }, bodies)].flatMap((found) => Object.values(found));
  const sources = [sourceText(place({ confirmed: [older] }), '2026-10-01').replace('1 Apr 2026', '${formatDate(confirmedFrom)}'), sourceText(place(), '2026-10-01'), sourceText(place({ startAmounts: null }), '2026-10-01')];
  expect([...Object.values(words), ...Object.values(done), ...Object.values(outside), ...wrong, ...sources, 'Taken from the pay of ', 'Confirmed by '].filter((said) => !text.includes(said))).toEqual([]);
  expect(new Set(wrong).size).toBe(6);
});

describe('the places', () => {
  it('say what they are, and what was compared', () => {
    expect([placeText(place()), checkedText(older)]).toEqual(['Town or city. Taken from the pay of August and January.', 'Notice, 30 Dec 2024. Confirmed by Meena Iyer.']);
    expect(bandTexts(bodies.upTo)).toEqual(['Up to ₹21,000', '₹21,001 to ₹30,000', '₹30,001 to ₹45,000', '₹45,001 to ₹60,000', '₹60,001 to ₹75,000', 'Above ₹75,000']);
  });

  it('have one Chennai, which the server names', () => {
    expect([kindsToAdd([place()]).map(({ value }) => value), kindsToAdd([place({ kind: 'CHENNAI' })]).map(({ value }) => value)]).toEqual([['TOWN', 'CHENNAI', 'VILLAGE'], ['TOWN', 'VILLAGE']]);
    expect([hasName({ kind: 'CHENNAI' }), addProblems({ version: 7, kind: 'CHENNAI', name: '' })]).toEqual([false, {}]);
    expect(addRequest({ version: 7, kind: 'CHENNAI', name: 'left over' }).body).toEqual({ kind: 'CHENNAI', name: '', version: 7 });
    expect([addRequest({ version: 7, kind: 'VILLAGE', name: ' Alanganallur ' }).body, removeRequest(place(), bodies)]).toEqual([{ kind: 'VILLAGE', name: 'Alanganallur', version: 7 }, { method: 'DELETE', path: '/payroll/local-bodies/p1', params: { version: 7 } }]);
  });
});

describe('the place of a shop', () => {
  it('is a state, and in Tamil Nadu a town or village', () => {
    expect([shopFacts(shop(), []), shopFacts(shop({ state: 'KL' }), []), shopFacts(shop({ state: 'TN', localBodyId: 'p1' }), [place()])].map((facts) => facts.map(({ value }) => value))).toEqual([['Not set', 'Not set'], ['Kerala', '—'], ['Tamil Nadu', 'Madurai']]);
    expect(shopRequest(shop(), { version: 7, state: 'KL', localBodyId: 'p1' })).toEqual({ method: 'PUT', path: '/payroll/shops/s1/place', body: { state: 'KL', localBodyId: null, version: 7 } });
    expect(shopRequest(shop(), { version: 7, state: 'TN', localBodyId: 'p1' }).body).toEqual({ state: 'TN', localBodyId: 'p1', version: 7 });
    expect([shopProblems({ version: 7, state: 'KL', localBodyId: '' }), Object.keys(shopProblems({ version: 7, state: 'TN', localBodyId: '' }))]).toEqual([{}, ['localBodyId']]);
  });

  it('offers the states of the website, from A to Z', () => {
    const states = [...website('lib/gst-states.ts').matchAll(/\{ code: '\d\d', name: '([^']+)', abbr: '([A-Z]{2})'(, legacy: true)? \}/g)];
    const wanted = states.filter(([, , , isOld]) => !isOld).map(([, name, abbr]) => `${abbr} ${name}`);
    expect(wanted.length).toBeGreaterThan(30);
    expect(STATE_OPTIONS.map(({ value, label }) => `${value} ${label}`).sort()).toEqual(wanted.sort());
    expect(STATE_OPTIONS[0].label).toBe('Andaman and Nicobar Islands');
  });
});

describe('the amounts of a place', () => {
  it('start with the half-year of the month, and with what is known for it', () => {
    expect(confirmStart(place(), bodies, '2027-01')).toEqual({ version: 7, from: '2026-10-01', document: '', documentDate: '', amount0: '0', amount1: '135', amount2: '315', amount3: '690', amount4: '1025', amount5: '1250' });
    expect(confirmStart(place({ confirmed: [older] }), bodies, '2027-01').amount5).toBe('500');
    // What was confirmed for a later half-year says nothing about an earlier one.
    expect(confirmStart(place({ confirmed: [{ ...older, from: '2027-04-01' }] }), bodies, '2027-01').amount5).toBe('1250');
    expect([confirmStart(place({ startAmounts: null }), bodies, '2027-01').amount0, confirmStart(place(), bodies, '2020-01').from]).toEqual(['', '2027-04-01']);
  });

  it('are those of another half-year once that is chosen', () => {
    const both = place({ confirmed: [{ ...older, from: '2026-10-01', amounts: LAW }, older] });
    expect([withHalfYear(both, bodies, '2026-04-01').amount5, withHalfYear(both, bodies, '2027-04-01').amount5, withHalfYear(both, bodies, '2026-04-01').from]).toEqual(['500', '1250', '2026-04-01']);
  });

  it('are whole rupees that never go down, and an empty one is no 0', () => {
    const typed = { ...confirmStart(place(), bodies, '2027-01'), document: 'Notice', documentDate: '2024-12-30' };
    expect(confirmProblems(typed, bodies)).toEqual({});
    expect(Object.keys(confirmProblems({ ...typed, amount0: '', amount2: '134', amount4: '10.5' }, bodies))).toEqual(['amount0', 'amount2', 'amount4']);
    expect([amountBox(3), confirmProblems({ ...typed, amount3: '315' }, bodies)]).toEqual(['amount3', {}]);
  });

  it('go as numbers, with the document and the version', () => {
    const typed = { ...confirmStart(place(), bodies, '2027-01'), document: ' Notice ', documentDate: '2024-12-30' };
    expect(confirmRequest(place(), typed, bodies)).toEqual({ path: '/payroll/local-bodies/p1/confirm', body: { from: '2026-10-01', amounts: LAW, document: 'Notice', documentDate: '2024-12-30', version: 7 } });
  });
});
