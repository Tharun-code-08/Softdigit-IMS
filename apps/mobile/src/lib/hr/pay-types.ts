/** What a staff record has to know of the payroll of the company (the website's hooks/use-pay-setup and use-bank-accounts). */

/** Only a company with the new payroll has it. `firstMonth`: from this month on it makes the runs, null while it has not been started. */
export type PayStart = { firstMonth: string | null };

/** Of the accounts of a person: what waits for the Owner, and what the Owner refused lately. An older server leaves it out. */
export type AccountsOfPerson = { changes?: { refused: unknown }[] };
export const hasWaitingAccount = (accounts: AccountsOfPerson | null | undefined) => (accounts?.changes ?? []).some(({ refused }) => !refused);
