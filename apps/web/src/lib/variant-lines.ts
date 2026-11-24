import type { VariantRow } from '@/hooks/use-variants';

export type VariantPick = { variant: VariantRow; quantity: number };

/**
 * B3.2b/c: a document's lines after picking a template's variants on line `index`. A variant already on another
 * line (in its stock unit: `existing`) gets the quantity added; the others become new lines (`make`) in that
 * line's place. A document is never left without a line.
 */
export function placeVariantLines<L>(
  lines: L[],
  index: number,
  picks: VariantPick[],
  how: {
    existing: (line: L, variantId: string) => boolean;
    add: (line: L, quantity: number) => L;
    make: (variant: VariantRow, quantity: number) => L;
    empty: () => L;
  },
): L[] {
  let next = [...lines];
  const fresh: L[] = [];
  for (const { variant, quantity } of picks) {
    const at = next.findIndex((line, i) => i !== index && how.existing(line, variant.id));
    if (at >= 0) next = next.map((line, i) => (i === at ? how.add(line, quantity) : line));
    else fresh.push(how.make(variant, quantity));
  }
  // A line no longer there (index -1): the variants go at the end.
  next = index >= 0 ? [...next.slice(0, index), ...fresh, ...next.slice(index + 1)] : [...next, ...fresh];
  return next.length ? next : [how.empty()];
}
