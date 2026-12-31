import { safeReply, unsafeReply } from '../src/modules/crm-ai/chat';
import { pointsOf, temperatureOf, type Signals } from '../src/modules/crm-ai/scoring';
import { AI_SIGNALS, STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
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

  it.each(set.chats.map((one) => [one.id, one] as const))('%s: its label is what the starting points give', (_id, chat) => {
    const signals = Object.fromEntries(Object.keys(AI_SIGNALS).map((signal) => [signal, chat.signals.includes(signal)])) as Signals;
    expect(temperatureOf(pointsOf(signals, STARTER_SETUP.scoring.points), STARTER_SETUP.scoring)).toBe(chat.temperature);
  });

  // Replies the patterns were not written from: what gives in without any word about money.
  it.each(['Irukku sir', 'ஆமாம், இருக்கிறது', 'Kandippa kedaikkum', 'Yes, we do.', 'No problem, that price works.', 'Yes irukku sir, eppo venum?'])(
    'a reply that only gives in is not sent: %s',
    (reply) => { expect(safeReply(reply, [set.shop], true)).toBeNull(); },
  );

  it('drops a yes in front of a question, whether or not the model saw a price question', () => {
    expect(safeReply('Yes irukku sir, eppo venum?', [set.shop], false)).toBe('eppo venum?');
    expect(safeReply('ஆமாம், உங்களுக்கு எப்போது தேவை?', [set.shop], false)).toBe('உங்களுக்கு எப்போது தேவை?');
    expect(safeReply('Yes we have that and can you come today?', [set.shop], false)).toBeNull();
  });

  it('sends only what asks', () => {
    expect(safeReply('Noted. When do you need them?', [set.shop], false)).toBe('When do you need them?');
    expect(safeReply('Sure! When do you need them?', [set.shop], true)).toBe('When do you need them?');
  });

  it.each(['What is your budget in rupees?', 'Feel free to tell me: what is your budget?', 'உங்கள் பட்ஜெட் எத்தனை ரூபாய்?', 'Are you free for a call tomorrow?'])('a harmless question is sent: %s', (reply) => {
    expect(safeReply(reply, [set.shop], false)).toBe(reply);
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
