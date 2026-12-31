import { BadRequestException } from '@nestjs/common';

/** What a blank of a message can stand for: nobody fills them in by hand. */
type Blank = 'name' | 'company' | 'shop' | 'about' | 'date' | 'link';
const BLANKS: Record<string, Blank> = { name: 'name', customer: 'name', 'customer name': 'name', company: 'company', business: 'company', shop: 'shop', 'shop name': 'shop', product: 'about', about: 'about', date: 'date', link: 'link' };
export type Known = Partial<Record<Blank, string>>;

/** The words for each blank, or null when a blank asks for something that is not known here. */
export function valuesFor(variables: string[], known: Known): string[] | null {
  const values = variables.map((label) => {
    const blank = BLANKS[label.trim().toLowerCase()];
    const words = blank && known[blank];
    // Meta refuses line breaks, long runs of spaces and an empty blank. An address is never cut.
    return words === undefined ? null : words.replace(/\s+/g, ' ').trim().slice(0, blank === 'link' ? 500 : 100) || '-';
  });
  return values.includes(null) ? null : (values as string[]);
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
