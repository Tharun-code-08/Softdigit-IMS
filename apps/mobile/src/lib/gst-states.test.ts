import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { gstStateName, placeOfSupplyText } from './gst-states';

it('the codes are those of the website', () => {
  const website = readFileSync(path.resolve(__dirname, '../../../web/src/lib/gst-states.ts'), 'utf8');
  const listed = [...website.matchAll(/\{ code: '(\d\d)', name: '([^']+)'/g)];
  expect(listed.length).toBeGreaterThan(35);
  for (const [, code, name] of listed) expect([code, gstStateName(code)]).toEqual([code, name]);
  const known = Array.from({ length: 100 }, (_, code) => String(code).padStart(2, '0')).filter((code) => gstStateName(code) !== null);
  expect(known).toHaveLength(listed.length);
});

it('a place of supply is written as on the website', () => {
  expect(['33', '96', '55', null, ''].map(placeOfSupplyText)).toEqual(['Tamil Nadu (33)', 'Other countries (96)', '55', null, null]);
});
