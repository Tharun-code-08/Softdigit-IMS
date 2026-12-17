import type { OutboundReply, QuickReply } from '../channels/channel-adapter.interface';

export const CAPABILITIES_TEXT = [
  'Here’s what I can do:',
  '',
  '📊 *Ask*: stock of an item, sales, what’s low, who owes you',
  '📝 *Draft*: purchase orders, sales orders, invoices, new products. Nothing is saved until you approve',
  '📷 *Send a photo*: a bill or a list, and I’ll turn it into a draft',
  '🔔 *Alerts*: say "stop daily summary" or "notification settings"',
  '',
  'Just type it the way you’d say it.',
].join('\n');

/** The same list for the panel in the web app, which has no notification commands. */
export const IN_APP_CAPABILITIES_TEXT = [
  'Here’s what I can do:',
  '',
  '- **Ask**: stock of an item, sales, what’s low, who owes you',
  '- **How to**: where to do something in the app',
  '- **Draft**: purchase orders, sales orders, invoices, new products. Nothing is saved until you approve',
  '- **Attach**: a spreadsheet, or a photo of a bill or list',
  '',
  'Just type it the way you’d say it.',
].join('\n');

const GREETINGS = [
  '👋 Hi! What shall we check today: stock, sales, or money due?',
  'Hello 😊 Ask me about your stock or sales, or tell me what to draft.',
  'Hey there 👋 Need a number, or shall I draft an order for you?',
];

export const MAIN_BUTTONS: [QuickReply, QuickReply, QuickReply] = [
  { id: 'snapshot', title: '📊 Snapshot' },
  { id: 'low_stock', title: '📦 Low stock' },
  { id: 'help', title: '❓ What can I do?' },
];

export type RuleName = 'greeting' | 'help' | 'thanks' | 'search';

type IntentRule = { name: RuleName; pattern: RegExp; reply: OutboundReply };

/**
 * Rule tier: deterministic, free, instant. Keep patterns anchored/tight.
 *
 * Button IDs tapped by the user arrive here as raw strings (e.g. "help").
 * Notification commands are handled upstream in NotificationCommandService.
 */
const RULES: IntentRule[] = [
  {
    name: 'greeting',
    pattern: /^(hi+|hey+|hello+|namaste|hola|good\s+(morning|afternoon|evening))[\s!.,:;)]*$/i,
    reply: { body: GREETINGS[0]!, buttons: MAIN_BUTTONS },
  },
  {
    name: 'help',
    // Also matches the "help" button ID
    pattern: /^(help|menu|options?|commands?|what can you do\??|capabilities)[\s!.?]*$/i,
    reply: { body: CAPABILITIES_TEXT, buttons: MAIN_BUTTONS },
  },
  {
    name: 'search',
    // The word alone says nothing to look for.
    pattern: /^(search|find|look up|lookup)[\s!.?]*$/i,
    reply: { body: '🔎 What should I look for? Type a product name or code, or for a document something like *send invoice 42*.' },
  },
  {
    name: 'thanks',
    pattern: /^(thanks?|thank you|thx|ty|ok(ay)?|great|nice|cool|👍|🙏)[\s!.]*$/i,
    reply: { body: 'Anytime! 👍' },
  },
];

export const isGreeting = (reply: string) => GREETINGS.includes(reply);

/** The rule a message is nothing but, with its WhatsApp reply, or null. */
export function matchRule(text: string): { name: RuleName; reply: OutboundReply } | null {
  const normalized = text.trim();
  const rule = normalized ? RULES.find((r) => r.pattern.test(normalized)) : undefined;
  if (!rule) return null;
  // A greeting is not answered the same way every time.
  const reply = rule.name === 'greeting' ? { ...rule.reply, body: GREETINGS[Math.floor(Math.random() * GREETINGS.length)]! } : rule.reply;
  return { name: rule.name, reply };
}
