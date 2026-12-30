import { PAYMENT_ROW, paymentSentence } from './payment-alert-text';

it.each([
  ['PAYMENT_HELD', '"Meena" held the salary of "Asha Rao".'],
  ['PAYMENT_RELEASED', '"Meena" released the held salary of "Asha Rao".'],
  ['PAYMENT_CAME_BACK', '"Meena" said that the salary of "Asha Rao" came back.'],
  ['PAYMENT_MISTAKE', '"Meena" said that the salary of "Asha Rao" was not paid, and recorded by mistake.'],
  ['PAYMENT_BANK_REFUSED', '"Suganya" sent the salary of "Asha Rao" to the bank, which did not pay it.'],
] as const)('the Owner is told what was done, without an amount: %s', (action, sentence) => {
  expect(paymentSentence(action, action === 'PAYMENT_BANK_REFUSED' ? '"Suganya"' : '"Meena"', '"Asha Rao"')).toBe(sentence);
  expect(PAYMENT_ROW[action]).not.toBe('');
});
