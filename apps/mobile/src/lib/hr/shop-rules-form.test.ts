import { describe, expect, it } from 'vitest';
import type { HrShop } from './shop-types';
import { saveRulesRequest, shopFacts, shopLines, shopRulesProblems, startRules, withCoordinate } from './shop-rules-form';

const shop: HrShop = { id: 's1', name: 'Main shop', latitude: 13.0827, longitude: 80.2707, radius: 100, outside: 'FLAG', noLocation: 'REFUSE', attendanceFrom: '2027-01-01' };
const bare: HrShop = { ...shop, latitude: null, longitude: null, attendanceFrom: null };
const none = { latitude: '', longitude: '' };
const chennai = { latitude: '13.0827', longitude: '80.2707' };

it('a shop says where it is and since when it has attendance', () => {
  expect(shopLines(shop)).toEqual(['Location: 13.0827, 80.2707', 'Attendance from: 1 Jan 2027']);
  expect(shopLines(bare)).toEqual(['Location: Not set', 'Attendance from: Not set']);
  expect(shopFacts(shop).map(({ value }) => value)).toEqual(['13.0827, 80.2707', '100 m', 'Allow and flag', 'Refuse', '1 Jan 2027']);
});

describe('the place', () => {
  it('fills both fields when two numbers are pasted at once, into either of them', () => {
    for (const text of ['13.0827, 80.2707', '13.0827,80.2707', ' 13.0827 80.2707 ', '(13.0827, 80.2707)', 'https://maps.example/@13.0827,80.2707,17z', 'https://maps.example/?q=13.0827,80.2707']) {
      expect(withCoordinate(none, 'latitude', text), text).toEqual(chennai);
      expect(withCoordinate({ latitude: '1.5', longitude: '' }, 'longitude', text), text).toEqual(chennai);
    }
    expect(withCoordinate(none, 'latitude', '-33.8688, 151.2093')).toEqual({ latitude: '-33.8688', longitude: '151.2093' });
    // The server takes seven decimals.
    expect(withCoordinate(none, 'latitude', '13.08270012345, 80.27070098765')).toEqual({ latitude: '13.0827001', longitude: '80.270701' });
  });

  it('leaves what is typed in its own field', () => {
    let place = none;
    for (const letter of '13.0827,80.2707') place = withCoordinate(place, 'latitude', place.latitude + letter);
    expect(place).toEqual({ latitude: '13.0827,80.2707', longitude: '' });
    // Also while it is taken out again.
    expect(withCoordinate(place, 'latitude', '13.0827,80.270')).toEqual({ latitude: '13.0827,80.270', longitude: '' });
    expect(withCoordinate(chennai, 'longitude', '80.27')).toEqual({ latitude: '13.0827', longitude: '80.27' });
  });

  it('is no place when it is one number, or no number at all', () => {
    for (const text of ['13.0827', '13, 80', 'near the temple', '113.0827, 80.2707']) expect(withCoordinate(none, 'latitude', text), text).toEqual({ latitude: text, longitude: '' });
  });
});

describe('the rules of a shop', () => {
  it('are both numbers of a place or neither, and a radius that the server takes', () => {
    expect(shopRulesProblems(startRules(shop))).toEqual({});
    expect(shopRulesProblems(startRules(bare))).toEqual({});
    expect(shopRulesProblems({ ...startRules(shop), longitude: ' ' })).toEqual({ longitude: 'Fill in both numbers, or neither.' });
    expect(shopRulesProblems({ ...startRules(shop), latitude: '90.1', longitude: '80,27' })).toEqual({ latitude: 'Enter a number from -90 to 90.', longitude: 'Enter a number from -180 to 180.' });
    for (const radius of ['', '49', '1001', '99.5']) expect(shopRulesProblems({ ...startRules(shop), radius })).toEqual({ radius: 'Enter whole metres, from 50 to 1000.' });
  });

  it('are sent whole, with nothing in place of what is empty', () => {
    expect(saveRulesRequest(shop, startRules(shop))).toEqual({
      method: 'PUT', path: '/hr-shops/s1', body: { latitude: 13.0827, longitude: 80.2707, radius: 100, outside: 'FLAG', noLocation: 'REFUSE', attendanceFrom: '2027-01-01' }, isOne: true,
    });
    expect(saveRulesRequest(bare, startRules(bare)).body).toMatchObject({ latitude: null, longitude: null, attendanceFrom: null });
    expect(saveRulesRequest(shop, { ...startRules(shop), latitude: ' 13.08270012345 ', radius: ' 250 ' }).body).toMatchObject({ latitude: 13.0827001, radius: 250 });
  });
});
