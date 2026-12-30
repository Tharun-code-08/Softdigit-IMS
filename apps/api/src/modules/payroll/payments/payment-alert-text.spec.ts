import { PAYMENT_ROW, paymentSentence } from './payment-alert-text';

it.each([
  ['PAYMENT_HELD', '"Meena" held the salary of "Asha Rao".'],
  ['PAYMENT_RELEASED', '"Meena" released the held salary of "Asha Rao".'],
  ['PAYMENT_CAME_BACK', '"Meena" said that the salary of "Asha Rao" came back.'],
  ['PAYMENT_MISTAKE', '"Meena" said that the salary of "Asha Rao" was not paid, and recorded by mistake.'],
  ['PAYMENT_NOT_PAID', '"Meena" said that the bank did not pay the salary of "Asha Rao".'],
  ['PAYMENT_BANK_REFUSED', 'The salary of "Asha Rao" was not paid by the bank.'],
  ['PAYMENT_BANK_RETURNED', 'The bank gave back the salary of "Asha Rao".'],
  ['PAYMENT_BANK_CHECK', 'Compare the salary of "Asha Rao" with your bank statement: the app cannot be sure what the bank did.'],
] as const)('the Owner is told what was done, without an amount: %s', (action, sentence) => {
  expect(paymentSentence(action, '"Meena"', '"Asha Rao"')).toBe(sentence);
  expect(PAYMENT_ROW[action]).not.toBe('');
});
