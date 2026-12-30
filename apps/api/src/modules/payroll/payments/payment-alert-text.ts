import { BANK_SAYS, type PAYMENT_STEPS } from '../../employees/hr-history';

export type PaymentStep = (typeof PAYMENT_STEPS)[number];

/** How the Owner is told of what somebody else did about the payment of a salary, around the names. Never an amount, an account or a reason. */
const SENTENCES: Record<PaymentStep, (names: string) => string> = {
  PAYMENT_HELD: (names) => `held the salary of ${names}`,
  PAYMENT_RELEASED: (names) => `released the held salary of ${names}`,
  PAYMENT_CAME_BACK: (names) => `said that the salary of ${names} came back`,
  PAYMENT_MISTAKE: (names) => `said that the salary of ${names} was not paid, and recorded by mistake`,
  PAYMENT_NOT_PAID: (names) => `said that the bank did not pay the salary of ${names}`,
  // What the bank said stands alone, without who released it.
  PAYMENT_BANK_REFUSED: (names) => `The salary of ${names} was not paid by the bank`,
  PAYMENT_BANK_RETURNED: (names) => `The bank gave back the salary of ${names}`,
  PAYMENT_BANK_CHECK: (names) => `Compare the salary of ${names} with your bank statement: the app cannot be sure what the bank did`,
};
/** The same in a row of the email, before who did it. */
export const PAYMENT_ROW: Record<PaymentStep, string> = {
  PAYMENT_HELD: 'salary held', PAYMENT_RELEASED: 'held salary released', PAYMENT_CAME_BACK: 'payment came back, entered', PAYMENT_MISTAKE: 'payment taken back as a mistake', 
  PAYMENT_NOT_PAID: 'entered as not paid by the bank', PAYMENT_BANK_REFUSED: 'the bank did not pay, released', PAYMENT_BANK_RETURNED: 'the bank gave it back, released', PAYMENT_BANK_CHECK: 'to compare with the bank statement, released',
};
export const PAYMENT_ALERT_TITLE = 'Payment of a salary changed';

/** `actor`, `names`: as the notices write them, in quotes. */
export const paymentSentence = (action: PaymentStep, actor: string, names: string): string => `${BANK_SAYS.has(action) ? '' : `${actor} `}${SENTENCES[action](names)}.`;
