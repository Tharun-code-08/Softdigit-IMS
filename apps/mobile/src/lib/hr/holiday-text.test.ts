import { describe, expect, it } from 'vitest';
import { appliesTo, holidayLines, holidayProblems, isOver, paidHolidaysText, removeHolidayRequest, saveHolidayRequest, shopsToChoose, startHoliday, yearsAround } from './holiday-text';
import { TODAY } from './roster-fixtures';
import type { Holiday } from './roster-types';

const [main, town, old] = [{ id: 's1', name: 'Main shop' }, { id: 's2', name: 'Town shop' }, { id: 's9', name: 'Old shop' }];
const pongal: Holiday = { id: 'h1', date: '2027-01-15', name: 'Pongal', kind: 'FESTIVAL', allShops: false, shops: [main, old], past: false };
const republicDay: Holiday = { id: 'h2', date: '2026-01-26', name: 'Republic Day', kind: 'NATIONAL', allShops: true, shops: [], past: true };

it('a holiday says its day, its kind and its shops', () => {
  expect(holidayLines(pongal)).toEqual(['Fri 15 Jan 2027', 'Festival, Main shop, Old shop']);
  expect(appliesTo(republicDay)).toBe('All shops');
  expect(yearsAround(TODAY)).toEqual([2025, 2026, 2027]);
});

it('the paid holidays of the shops stand in one line, those with the same numbers together', () => {
  const allowed = { national: 4, festival: 5 };
  const rule = 'A shop gives 9 paid holidays a year: 4 national and 5 festival.';
  const counted = (...shops: [{ id: string; name: string }, number, number][]) => paidHolidaysText({ year: 2027, allowed, shops: shops.map(([shop, national, festival]) => ({ ...shop, national, festival })) });
  expect(counted()).toBe(rule);
  expect(counted([main, 4, 5])).toBe(`${rule} In 2027 Main shop has 4 national and 5 festival.`);
  expect(counted([main, 4, 5], [town, 4, 5])).toBe(`${rule} In 2027 every shop has 4 national and 5 festival.`);
  expect(counted([main, 4, 5], [town, 3, 0])).toBe(`${rule} In 2027: Main shop 4 national and 5 festival; Town shop 3 national and 0 festival.`);
});

describe('what is typed for a holiday', () => {
  it('starts with what the holiday has', () => {
    expect(startHoliday(null)).toMatchObject({ date: '', kind: 'FESTIVAL', allShops: true, shopIds: [] });
    expect(startHoliday(pongal)).toMatchObject({ date: '2027-01-15', name: 'Pongal', allShops: false, shopIds: ['s1', 's9'] });
    // One of its shops is closed by now.
    expect(shopsToChoose([main, town], pongal)).toEqual([main, town, old]);
    expect(shopsToChoose([main, town], null)).toEqual([main, town]);
  });

  it('needs a reason when the old or the new day is over', () => {
    expect([isOver('', null, TODAY), isOver(TODAY, null, TODAY), isOver('2026-12-22', null, TODAY), isOver('2027-01-26', republicDay, TODAY)]).toEqual([false, false, true, true]);
    expect(holidayProblems({ ...startHoliday(republicDay), reason: ' ' }, true)).toEqual({ reason: 'Write why. The paid days of that time change.' });
  });

  it('says what is missing', () => {
    expect(Object.keys(holidayProblems({ ...startHoliday(null), allShops: false }, false))).toEqual(['date', 'name', 'shopIds']);
    expect(holidayProblems(startHoliday(pongal), false)).toEqual({});
  });

  it('sends the shops only when it is not for all of them', () => {
    const form = { ...startHoliday(pongal), name: ' Pongal ', reason: 'never asked for' };
    const body = { date: '2027-01-15', name: 'Pongal', kind: 'FESTIVAL', allShops: false, shopIds: ['s1', 's9'] };
    expect(saveHolidayRequest(pongal, form, false)).toEqual({ method: 'PATCH', path: '/hr-holidays/h1', body, isOne: true });
    expect(saveHolidayRequest(null, { ...form, allShops: true, reason: ' Forgotten ' }, true)).toEqual({ path: '/hr-holidays', body: { ...body, allShops: true, shopIds: [], reason: 'Forgotten' }, isOne: true });
    expect([removeHolidayRequest(pongal, ''), removeHolidayRequest(pongal, 'Why')].map(({ path, body: sent }) => [path, sent])).toEqual([['/hr-holidays/h1/remove', {}], ['/hr-holidays/h1/remove', { reason: 'Why' }]]);
  });
});
