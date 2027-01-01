import type { SetupDocument } from '../types';
import { TEMPERATURES } from '../words';
import type { Channel, Choices, Condition, Count, LeadCondition } from './types';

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

/** The same for a group of open leads. */
export function leadConditionInWords(one: LeadCondition, setup?: Pick<SetupDocument, 'sources' | 'statuses'>): string {
  const named = (list: readonly { key: string; name: string }[] | undefined, keys: string[]) => keys.map((key) => list?.find((each) => each.key === key)?.name ?? key).join(' or ');
  switch (one.kind) {
    case 'source': return `Came from ${named(setup?.sources, one.anyOf)}`;
    case 'status': return `Status is ${named(setup?.statuses, one.anyOf)}`;
    case 'temperature': return `The AI calls them ${one.anyOf.map((value) => TEMPERATURES.find((each) => each.value === value)?.label ?? value).join(' or ')}`;
    case 'city': return `City is ${one.anyOf.join(' or ')}`;
    case 'label': return `Has the label ${one.anyOf.join(' or ')}`;
    case 'added': return one.not ? `Added more than ${one.days} days ago` : `Added in the last ${one.days} days`;
  }
}

/** Why some of a group are not written to, the biggest reason first. */
export function whyWithout({ without }: Pick<Count, 'without'>, channel: Channel = 'WHATSAPP'): string[] {
  const mail = channel === 'EMAIL';
  const words: [number, string][] = [
    [without.notAsked, `have not agreed to offers from this shop ${mail ? 'by email' : 'on WhatsApp'}`],
    [without.stopped, 'asked for no more messages'],
    [without.noNumber, mail ? 'have no email address' : 'have no mobile number'],
    [without.sameNumber, `share ${mail ? 'an address' : 'a number'} with somebody else, who gets it once`],
    [without.cameBack ?? 0, 'had an email that came back, or reported one as spam'],
  ];
  return words.filter(([people]) => people > 0).sort((a, b) => b[0] - a[0]).map(([people, why]) => `${people} ${why}`);
}
