const LETTERS = /[.*+?^${}()|[\]\\]/g;

/** A number however it is typed, with or without the country before it; an email as a whole, not as the end of a longer one. */
const patternOf = (value: string): string =>
  value.includes('@')
    ? `(?<![\\w.%+-])${value.toLowerCase().replace(LETTERS, '\\$&')}(?![\\w-]|\\.\\w)`
    : `(?<!\\d)(?:\\+?\\d{1,3}[ ().-]*)?${value.replace(/\D/g, '').slice(-10).split('').join('[ ().-]*')}(?!\\d)`;

/** Whether something that was typed in holds one of these numbers (E.164) or emails. Each value is looked at by itself. */
export function saysPoint(data: unknown, values: string[]): boolean {
  if (values.length === 0) return false;
  const pattern = new RegExp(values.map(patternOf).join('|'), 'i');
  const inside = (one: unknown): boolean =>
    typeof one === 'string' || typeof one === 'number' ? pattern.test(String(one)) : Array.isArray(one) ? one.some(inside) : one !== null && typeof one === 'object' && Object.values(one).some(inside);
  return inside(data);
}
