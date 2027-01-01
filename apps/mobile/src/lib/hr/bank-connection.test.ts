import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { accountHint, BANK_NOTES, BANK_TEST, BANK_WORDS, bankProblems, bankRequest, bankStart, connectionFacts, isOtherConnection, notReadyText, readyBanks, type BankConnection, type BankSettings } from './bank-connection';

const connection: BankConnection = { bank: 'ICICI', name: 'ICICI Bank', isOn: true, accountEnding: '7890', ifsc: 'ICIC0000123', monthlyLimit: '500000.00', testedAt: null };
const banks = [{ code: 'ICICI', name: 'ICICI Bank', isReady: true }, { code: 'HDFC', name: 'HDFC Bank', isReady: false }, { code: 'SBI', name: 'State Bank of India', isReady: false }];
const settings = (more: Partial<BankSettings> = {}): BankSettings => ({ banks, connection, ...more });

it('the bank for salaries has the words of the website', () => {
  const text = readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/payroll/setup/BankConnectionCard.tsx'), 'utf8').replace(/\r/g, '');
  const empty = { ...bankStart(settings({ connection: null })), bank: '' };
  const said = [
    ...Object.values(BANK_WORDS), ...Object.values(BANK_NOTES), ...Object.values(bankProblems(settings({ connection: null }), empty)), ...connectionFacts(connection).map(({ label }) => `label="${label}"`), 'Not tested yet', 'Switched off', 'Tested ', 'Not ready yet: ', 'Leave empty to keep the account ending ',
  ];
  expect(said.filter((words) => !text.includes(words))).toEqual([]);
});

it('says what can be connected, and how the connection stands', () => {
  expect([readyBanks(settings()).map(({ code }) => code), notReadyText(settings()), notReadyText({ banks: [banks[0]] })]).toEqual([['ICICI'], 'Not ready yet: HDFC Bank and State Bank of India.', null]);
  const status = (more: Partial<BankConnection>) => connectionFacts({ ...connection, ...more })[3].value;
  expect([status({}), status({ isOn: false, testedAt: '2027-01-04T06:30:00.000Z' }), status({ testedAt: '2027-01-04T06:30:00.000Z' })]).toEqual(['Not tested yet', 'Switched off', 'Tested 4 Jan 2027, 12:00']);
  expect(connectionFacts(connection).map(({ value }) => value).slice(0, 3)).toEqual(['ICICI Bank', 'ending 7890, ICIC0000123', '₹5,00,000']);
});

describe('another connection', () => {
  it('begins without the number of the account, and with the only bank there is', () => {
    expect(bankStart(settings())).toEqual({ bank: 'ICICI', account: '', ifsc: 'ICIC0000123', monthlyLimit: '500000.00', isOn: true });
    expect([bankStart(settings({ connection: null })).bank, bankStart({ banks: [banks[1]], connection: null }).bank]).toEqual(['ICICI', '']);
  });

  it('keeps the account only with the same bank', () => {
    const typed = bankStart(settings());
    expect([bankProblems(settings(), typed), accountHint(settings(), typed)]).toEqual([{}, 'Leave empty to keep the account ending 7890.']);
    expect([bankProblems(settings(), { ...typed, bank: 'HDFC' }), accountHint(settings(), { bank: 'HDFC' })]).toEqual([{ account: 'Type the account number.' }, undefined]);
    expect(Object.keys(bankProblems(settings(), { ...typed, ifsc: ' ', monthlyLimit: '0' }))).toEqual(['ifsc', 'monthlyLimit']);
  });

  it('is not saved over one that somebody changed meanwhile, as an empty account would keep theirs', () => {
    const now = (more: Partial<BankConnection>) => isOtherConnection(settings(), settings({ connection: { ...connection, ...more } }));
    expect([now({}), now({ testedAt: '2027-01-04T06:30:00.000Z' }), now({ accountEnding: '1111' }), now({ ifsc: 'ICIC0000999' }), now({ monthlyLimit: '1.00' }), now({ isOn: false })]).toEqual([false, false, true, true, true, true]);
    expect([isOtherConnection(settings({ connection: null }), settings({ connection: null })), isOtherConnection(settings({ connection: null }), settings())]).toEqual([false, true]);
  });

  it('sends the account only when a new one was typed', () => {
    const typed = { ...bankStart(settings()), ifsc: ' icic0000123 ', monthlyLimit: '600000.' };
    expect(bankRequest(typed)).toEqual({ method: 'PUT', path: '/payroll/bank-connection', body: { bank: 'ICICI', ifsc: 'ICIC0000123', monthlyLimit: '600000', isOn: true } });
    expect(bankRequest({ ...typed, account: ' 001234567890 ' }).body).toMatchObject({ account: '001234567890' });
    expect(BANK_TEST.path).toBe('/payroll/bank-connection/test');
  });
});
