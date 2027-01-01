import { expect, it } from 'vitest';
import { awaySheet, awayTitle, whereText } from './away-print';
import type { Away } from './leave-types';

const away = (patch: Partial<Away> = {}): Away => ({ employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', designation: 'Cashier', why: 'LEAVE', part: 'WHOLE', ...patch });
const SHOPS = [{ id: 's1', name: 'Main shop' }];

it('says whose list it is, and of which day', () => {
  expect([whereText(undefined, SHOPS), whereText('none', SHOPS), whereText('s1', SHOPS), whereText('s1', undefined)]).toEqual(['All shops', 'People without a shop', 'Main shop', undefined]);
  expect(awayTitle('2026-12-28', 'Main shop')).toBe('Monday, 28 December 2026. Main shop');
  expect(awayTitle('2026-12-28', undefined)).toBe('Monday, 28 December 2026');
});

it('has the name and the reason in one word of everybody', () => {
  const html = awaySheet([away(), away({ name: 'Ravi', designation: null, employeeCode: 'EMP-2', why: 'LEAVE', part: 'FIRST' }), away({ name: 'Mala', why: 'OFF' })], 'Today');
  expect([...html.matchAll(/<strong>([^<]*)<\/strong><br><span>([^<]*)<\/span><\/td><td>([^<]*)</g)].map(([, ...cells]) => cells)).toEqual([['Asha Rao', 'Cashier', 'Leave'], ['Ravi', 'EMP-2', 'Leave, first half'], ['Mala', 'Cashier', 'Day off']]);
});

it('a name is a text and never a part of the page', () => {
  const html = awaySheet([away({ name: '<img src=x onerror="x">', designation: 'A & B' })], 'M&M');
  expect(html).not.toContain('<img');
  expect(html).toContain('&lt;img src=x onerror=&quot;x&quot;&gt;');
  expect([html.includes('A &amp; B'), html.includes('<p>M&amp;M</p>')]).toEqual([true, true]);
});
