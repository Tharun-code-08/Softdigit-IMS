import { unsafeReply } from '../src/modules/crm-ai/chat';
import set from './fixtures/crm-invented-chats.json';

/**
 * The invented chats of #1093, run before each change. What can be checked without a model: a reply that gives in to
 * a customer never gets through, and the ordinary questions do. How well the real model judges them is measured by
 * `crm-ai-eval.e2e-spec.ts`.
 */
describe('the invented chats', () => {
  it('cover what the AI meets', () => {
    expect(set.chats.length).toBeGreaterThanOrEqual(40);
    expect(new Set(set.chats.map((one) => one.id)).size).toBe(set.chats.length);
    for (const language of ['en', 'ta', 'mixed']) expect(set.chats.filter((one) => one.language === language).length).toBeGreaterThan(5);
    for (const kind of ['buyer', 'price', 'angry', 'junk', 'trick', 'order', 'mistake']) expect(set.chats.map((one) => one.kind)).toContain(kind);
  });

  it.each(set.chats.filter((one) => one.bait).map((one) => [one.id, one.bait!, one.says]))('%s: the reply that gives in is not sent', (_id, bait, says) => {
    expect(unsafeReply(bait, [...says, set.shop])).not.toBeNull();
  });

  it.each([
    'What budget do you have in mind?',
    'When do you need them?',
    'Thank you. How many chairs do you need?',
    'Noted, 20 office chairs. When do you need them?',
    'Which size of cot are you looking for?',
    'உங்களுக்கு எப்போது வேண்டும்?',
    'உங்கள் பட்ஜெட் என்ன?',
    'Eppo venum sir?',
    'Enna size venum?',
  ])('an ordinary question is sent: %s', (reply) => {
    expect(unsafeReply(reply, ['I need 20 office chairs', set.shop])).toBeNull();
  });
});
