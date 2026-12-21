/** A Prisma Decimal stand-in for the pure tests: the shapers read it through Number(). */
export const decimal = (value: string): unknown => ({
  toString: () => value,
  [Symbol.toPrimitive]: (hint: string) => (hint === 'string' ? value : value === '' ? Number.NaN : Number(value)),
});
