import { BadRequestException } from '@nestjs/common';

/** What a blank of a message can stand for in a campaign: nobody fills them in by hand. */
const BLANKS: Record<string, 'name' | 'shop'> = { name: 'name', customer: 'name', 'customer name': 'name', shop: 'shop', 'shop name': 'shop' };

/** The words for each blank, or null when a blank asks for something else. */
export function valuesFor(variables: string[], known: { name: string; shop: string }): string[] | null {
  const values = variables.map((label) => BLANKS[label.trim().toLowerCase()]);
  // Meta refuses line breaks and long runs of spaces in a blank.
  return values.every(Boolean) ? values.map((one) => known[one!].replace(/\s+/g, ' ').trim().slice(0, 60) || '-') : null;
}

/** What a refusal of Meta means for the rest of the campaign (Meta's list of error codes, December 2026). */
export type Refusal = 'person' | 'stopped' | 'slower' | 'campaign' | 'unknown';
/** Not on WhatsApp, enough offers for now, part of a trial of Meta. */
const PERSON = [130472, 131026, 131049];
const SLOWER = [4, 80007, 130429, 131056];
const CAMPAIGN = [190, 368, 131031, 131042, 131048, 132001, 132015, 132016];
export function refusalOf(code: number | undefined): Refusal {
  if (code === 131050) return 'stopped';
  if (code !== undefined && SLOWER.includes(code)) return 'slower';
  if (code !== undefined && CAMPAIGN.includes(code)) return 'campaign';
  // Whatever is not surely about one person would go wrong for everybody after them too.
  return code !== undefined && PERSON.includes(code) ? 'person' : 'unknown';
}

/** Rupees, worked out in ten-thousandths so that no part is lost on the way. */
export function costOf(people: number, rate: number | string | null): string | null {
  if (rate === null) return null;
  const parts = Math.round(Number(rate) * 10_000);
  if (!Number.isSafeInteger(parts * people)) throw new BadRequestException('This is too much for one campaign');
  return (Math.ceil((parts * people) / 100) / 100).toFixed(2);
}
