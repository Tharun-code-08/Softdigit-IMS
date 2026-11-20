import { randomInt } from 'crypto';

type CompanyLookup = { company: { findUnique(args: { where: { companyCode: string }; select: { id: true } }): Promise<unknown> } };

// No 0/O or 1/I, so a code read off a screen can be typed on a phone without guessing.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * A short company code people can type in the mobile app: up to six letters of the name
 * plus three random characters (for example RAVI4K7). Checked for uniqueness; the unique
 * index on company_code stays the real guard against a race.
 */
export async function uniqueCompanyCode(db: CompanyLookup, name: string): Promise<string> {
  const base = (name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)) || 'ORG';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const suffix = Array.from({ length: attempt < 10 ? 3 : 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    const candidate = `${base}${suffix}`;
    if (!(await db.company.findUnique({ where: { companyCode: candidate }, select: { id: true } }))) return candidate;
  }
  throw new Error('Could not find a free company code');
}
