/**
 * What the address of an HR page can say: its filters, its search, and the record it is about. A link can hold anything, so a
 * page takes only what it knows. Pure rules, tested in address.test.ts.
 */
export const ID = /^[A-Za-z0-9-]{1,64}$/;
export const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
/** A person and a day, as the website writes an open day. */
export const PERSON_AND_DAY = /^[A-Za-z0-9-]{1,64}:20\d\d-\d\d-\d\d$/;

/** The server searches for no longer text. */
const MOST_TYPED = 100;

/** The values that are known, what they look like, or a rule such as `isRealDay`. `search`: whatever somebody has typed. */
export type AddressRule = readonly string[] | RegExp | ((value: string) => boolean) | 'search';
export type AddressRules = Record<string, AddressRule>;
export type Asked<R extends AddressRules> = { [K in keyof R]?: R[K] extends readonly (infer Value)[] ? Value : string };

function takes(rule: AddressRule, value: string): boolean {
  if (rule === 'search') return value !== '';
  if (rule instanceof RegExp) return rule.test(value);
  return typeof rule === 'function' ? rule(value) : rule.includes(value);
}

export function readAddress<const R extends AddressRules>(address: Record<string, string | string[] | undefined>, rules: R): Asked<R> {
  const asked = Object.entries(rules).flatMap(([name, rule]) => {
    const said = address[name];
    if (typeof said !== 'string') return [];
    const value = rule === 'search' ? said.trim().slice(0, MOST_TYPED) : said;
    return takes(rule, value) ? [[name, value]] : [];
  });
  return Object.fromEntries(asked) as unknown as Asked<R>;
}
