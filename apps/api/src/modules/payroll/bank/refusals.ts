import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { RoleName } from '@prisma/client';
import { hrRefusal } from '../../../common/auth/hr-office.service';
import type { Named } from '../../hr-setup-list/setup-facts';
import { who } from '../../hr-setup-list/setup-lines';

/** What is said when the bank cannot be connected or asked to pay. Never a number of an account. */

const conflict = (code: string, message: string, details?: object) => new ConflictException({ message, code, ...(details && { details }) });

/** Who may move the company's money. */
export function assertOwnerPays({ role }: { role: RoleName }): void {
  if (role !== 'OWNER') throw hrRefusal('OWNER_ONLY', 'Only the Owner pays salaries from the bank.');
}

export const noBankKey = () => new ServiceUnavailableException('Paying from the bank is not set up on this server.');
export const notConnected = () => conflict('BANK_NOT_CONNECTED', 'No bank is connected and tested. Connect the bank on the pay settings page first.');
export const paymentsOpen = () =>
  conflict('BANK_PAYMENTS_OPEN', 'Payments are still with this bank or were paid in the last days and are being watched. The bank and the account can be changed afterwards.');
export const overLimit = () => conflict('OVER_BANK_LIMIT', 'With these salaries more than your limit for one month would go to the bank. Nothing was sent. You can raise the limit at the bank connection.');
export const firstTime = (people: readonly Named[]) =>
  conflict('FIRST_PAYMENT_TO_ACCOUNT', `${who(people, 'has', 'have')} an account that was never paid from here. Check it and tick it, then pay.`, { people: people.map(({ name }) => name) });
export const atApproval = () => conflict('AT_APPROVAL', "The bank still waits for its approval and can pay it. Delete it in your bank's internet banking first.");
export const stillSending = () => conflict('STILL_SENDING', 'The app has not heard from the bank about this yet. Try again in a few minutes.');
