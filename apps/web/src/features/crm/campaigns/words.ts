import type { Choices, Condition, Count } from './types';

export const splitWords = (text: string) => text.split(',').map((one) => one.trim()).filter(Boolean);

/** A condition as a sentence. */
export function conditionInWords(one: Condition, choices?: Choices): string {
  switch (one.kind) {
    case 'bought': return `${one.not ? 'Did not buy' : 'Bought'} ${one.category || 'anything'} in the last ${one.days} days`;
    case 'spent': return `Bought for ₹${one.atLeast.toLocaleString('en-IN')} or more in the last ${one.days} days`;
    case 'city': return `City is ${one.anyOf.join(' or ')}`;
    case 'group': return `Customer group is ${one.ids.map((id) => choices?.groups.find((group) => group.id === id)?.name ?? 'one that is gone').join(' or ')}`;
    case 'points': return `A lead of theirs has ${one.atLeast} points or more`;
    case 'field': return `${choices?.fields.find((field) => field.key === one.key)?.name ?? one.key} is ${one.anyOf.join(' or ')}`;
  }
}

/** Why some of a group are not written to, the biggest reason first. */
export function whyWithout({ without }: Pick<Count, 'without'>): string[] {
  const words: [number, string][] = [
    [without.notAsked, 'have not agreed to offers from this shop on WhatsApp'],
    [without.stopped, 'asked for no more messages'],
    [without.noNumber, 'have no mobile number'],
    [without.sameNumber, 'share a number with another customer, who gets it once'],
  ];
  return words.filter(([people]) => people > 0).sort((a, b) => b[0] - a[0]).map(([people, why]) => `${people} ${why}`);
}
