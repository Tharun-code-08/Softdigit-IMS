import type { GoldenCase } from './golden-cases';

/**
 * Questions about where things are, asked in the phone app in words that no ready answer knows, so the model answers them:
 * it has to name the buttons of the app. They run with the web set (`npm run ai:eval:chat --workspace=api`), and alone with
 * `--set phone`.
 */

/** Words of the website, which mean nothing on a phone, and tabs that other versions of the app call something else. */
const NOT_ON_THE_PHONE = [/ctrl\s*\+/i, /side\s?bar/i, /paper\s?clip/i, /\bTransactions\b/, /\bDocuments tab\b/i];

const howTo = (id: string, question: string, mustMatch: RegExp[]): GoldenCase => ({
  id: `phone-${id}`,
  area: 'boundary',
  phone: true,
  draft: true,
  question,
  fixtures: {},
  mustMatch,
  mustNotMatch: NOT_ON_THE_PHONE,
  maxToolCalls: 1,
  maxChars: 700,
});

export const PHONE_CASES: GoldenCase[] = [
  howTo('receive', 'a lorry came with goods from our supplier, where do I put that in?', [/Receive goods/i]),
  howTo('new-bill', 'where is the button to write a bill for a customer on credit', [/New bill/i, /Accounting/i]),
  howTo('transfer-hinglish', 'ek dukaan se dusri dukaan maal bhejna ho to app mein kahan jana hai', [/Move stock/i]),
  howTo('count', 'I want to check the shelves against what the app says. Which button?', [/Stock count/i]),
  howTo('import', 'how can I bring my 500 products from Excel into the app on this phone?', [/website/i]),
  howTo('users', 'my new cashier needs his own login, where do I add him', [/website|People/i]),
];
