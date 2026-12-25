import * as XLSX from 'xlsx';
import { leaveFrom, leaveType } from './leave.testing';
import { openingTemplate } from './opening-template';

describe('the file to fill in with opening balances', () => {
  const aboutDays = (...start: Parameters<typeof leaveFrom>) => {
    const { Sheets } = XLSX.read(openingTemplate({ start: leaveFrom(...start), types: [leaveType()], people: [] }), { type: 'buffer' });
    return XLSX.utils.sheet_to_json<string[]>(Sheets['How to'], { header: 1 }).at(-1)![1];
  };

  it('says which days the numbers leave out, with the leave year as the page calls it', () => {
    const asked = (day: string) => `What the person has left at the start of ${day}, before the days given on that day.`;
    expect(aboutDays('2027-01-01')).toBe(`${asked('1 January 2027')} Without the days of 2027. An empty cell is 0.`);
    expect(aboutDays('2027-04-01', 4)).toBe(`${asked('1 April 2027')} Without the days of April 2027 to March 2028. An empty cell is 0.`);
    expect(aboutDays('2027-02-01', 4)).toBe(`${asked('1 February 2027')} An empty cell is 0.`);
  });
});
