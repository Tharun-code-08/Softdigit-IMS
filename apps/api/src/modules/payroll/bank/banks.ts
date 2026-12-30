import type { BankConnector } from './connector';
import { PretendBank } from './pretend-bank';

/** The banks that are planned. One is ready once it has a connection here. */
export const BANKS = [
  { code: 'ICICI', name: 'ICICI Bank' }, { code: 'HDFC', name: 'HDFC Bank' }, { code: 'AXIS', name: 'Axis Bank' }, { code: 'CANARA', name: 'Canara Bank' },
  { code: 'SBI', name: 'State Bank of India' }, { code: 'KOTAK', name: 'Kotak Mahindra Bank' }, { code: 'PNB', name: 'Punjab National Bank' }, { code: 'UNION', name: 'Union Bank of India' },
] as const;

export type BankChoice = { code: string; name: string; isReady: boolean };

export class BankConnectors {
  constructor(private readonly all: readonly BankConnector[]) {}

  /** The pretend bank needs both: a server that is not production, and somebody who asks for it. */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): BankConnectors {
    return new BankConnectors(env.NODE_ENV !== 'production' && env.BANK_PAY_PRETEND === '1' ? [new PretendBank()] : []);
  }

  of(code: string): BankConnector | null {
    return this.all.find((connector) => connector.code === code) ?? null;
  }

  choices(): BankChoice[] {
    const planned = BANKS.map(({ code, name }) => ({ code, name, isReady: this.of(code) !== null }));
    const others = this.all.filter(({ code }) => !BANKS.some((bank) => bank.code === code)).map(({ code, name }) => ({ code, name, isReady: true }));
    return [...planned, ...others];
  }
}
