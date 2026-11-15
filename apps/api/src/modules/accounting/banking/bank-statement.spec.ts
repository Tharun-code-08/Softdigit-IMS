import { detectDateOrder, parseStatementAmount, parseStatementDate, readStatementRows, statementKeys, suggestStatementMapping } from './bank-statement';

const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

describe('suggestStatementMapping', () => {
  it('reads the column names Indian banks use', () => {
    // HDFC
    expect(suggestStatementMapping(['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'])).toEqual({
      date: 0,
      description: 1,
      reference: 2,
      valueDate: 3,
      withdrawal: 4,
      deposit: 5,
      balance: 6,
    });
    // ICICI
    expect(suggestStatementMapping(['S No.', 'Value Date', 'Transaction Date', 'Cheque Number', 'Transaction Remarks', 'Withdrawal Amount (INR )', 'Deposit Amount (INR )', 'Balance (INR )'])).toEqual({
      date: 2,
      valueDate: 1,
      reference: 3,
      description: 4,
      withdrawal: 5,
      deposit: 6,
      balance: 7,
    });
    // SBI and Axis
    expect(suggestStatementMapping(['Txn Date', 'Value Date', 'Description', 'Ref No./Cheque No.', 'Debit', 'Credit', 'Balance'])).toMatchObject({ date: 0, valueDate: 1, description: 2, reference: 3, withdrawal: 4, deposit: 5, balance: 6 });
    expect(suggestStatementMapping(['Tran Date', 'CHQNO', 'PARTICULARS', 'DR', 'CR', 'BAL', 'SOL'])).toMatchObject({ date: 0, reference: 1, description: 2, withdrawal: 3, deposit: 4, balance: 5 });
  });

  it('takes one amount column with its Dr/Cr column when there are no separate ones', () => {
    expect(suggestStatementMapping(['Posting Date', 'Details', 'Amount', 'Dr/Cr', 'Balance'])).toEqual({ date: 0, description: 1, amount: 2, drCr: 3, balance: 4 });
  });
});

describe('parseStatementDate', () => {
  it('reads the ways statements write dates', () => {
    expect(iso(parseStatementDate('2026-11-05'))).toBe('2026-11-05');
    expect(iso(parseStatementDate('05/11/2026'))).toBe('2026-11-05');
    expect(iso(parseStatementDate('05-11-26'))).toBe('2026-11-05');
    expect(iso(parseStatementDate('5.11.2026'))).toBe('2026-11-05');
    expect(iso(parseStatementDate('05-Nov-2026'))).toBe('2026-11-05');
    expect(iso(parseStatementDate('05 Nov 26'))).toBe('2026-11-05');
    expect(iso(parseStatementDate('Nov 05, 2026'))).toBe('2026-11-05');
    expect(iso(parseStatementDate('05/11/2026 14:32:10'))).toBe('2026-11-05');
    expect(iso(parseStatementDate('46331'))).toBe('2026-11-05');
    expect(iso(parseStatementDate('11/05/2026', 'MDY'))).toBe('2026-11-05');
  });

  it('refuses what is not a date', () => {
    expect(parseStatementDate('31/02/2026')).toBeNull();
    expect(parseStatementDate('Opening Balance')).toBeNull();
    expect(parseStatementDate('')).toBeNull();
    expect(parseStatementDate('13/13/2026')).toBeNull();
  });

  it('assumes day first unless the dates show month first', () => {
    expect(detectDateOrder(['05/11/2026', '06/11/2026'])).toBe('DMY');
    expect(detectDateOrder(['11/05/2026', '11/25/2026'])).toBe('MDY');
    expect(detectDateOrder(['25/11/2026', '11/05/2026'])).toBe('DMY');
  });
});

describe('parseStatementAmount', () => {
  it('reads Indian grouping, currency signs, Cr/Dr tags and debit brackets', () => {
    const read = (raw: string) => {
      const a = parseStatementAmount(raw);
      return a ? `${a.value.toFixed(2)}${a.side ? ` ${a.side}` : ''}` : null;
    };
    expect(read('1,23,456.78')).toBe('123456.78');
    expect(read('₹ 1,234.00')).toBe('1234.00');
    expect(read('INR 500')).toBe('500.00');
    expect(read('1,200.00 Cr')).toBe('1200.00 CR');
    expect(read('Dr 350.50')).toBe('350.50 DR');
    expect(read('(500.00)')).toBe('-500.00');
    expect(read('500.00-')).toBe('-500.00');
    expect(read('-75')).toBe('-75.00');
    expect(read('')).toBe('0.00');
    expect(read('-')).toBe('0.00');
    expect(read('abc')).toBeNull();
  });
});

describe('readStatementRows', () => {
  const hdfc = [
    ['HDFC BANK Ltd.', '', '', '', '', '', ''],
    ['Statement of account', '', '', '', '', '', ''],
    ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
    ['', 'Opening Balance', '', '', '', '', '10,000.00'],
    ['01/11/26', 'UPI-ACME TRADERS-ACME@OKHDFC', '0000412345678901', '01/11/26', '', '25,000.00', '35,000.00'],
    ['', 'PAYMENT FOR INV-00012', '', '', '', '', ''],
    ['02/11/26', 'NEFT DR-SUPPLIER LTD', 'N306262111', '02/11/26', '12,500.50', '', '22,499.50'],
    ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
    ['03/11/26', 'CHQ DEP 123456', '123456', '03/11/26', '', '1,000.00', '23,499.50'],
    ['', '', '', '', '', '', ''],
    ['STATEMENT SUMMARY', '', '', '', '', '', ''],
    ['Total', '', '', '', '12,500.50', '26,000.00', ''],
  ];
  const mapping = suggestStatementMapping(hdfc[2]);

  it('takes the transactions: narrations carried over, repeated headers, opening balance and summary skipped', () => {
    const { rows, skipped, problems } = readStatementRows(hdfc, 3, mapping, 'DMY');
    expect(problems).toEqual([]);
    expect(rows.map((r) => ({ line: r.line, date: iso(r.date), description: r.description, reference: r.reference, deposit: r.deposit.toFixed(2), withdrawal: r.withdrawal.toFixed(2), balance: r.balance?.toFixed(2) }))).toEqual([
      { line: 5, date: '2026-11-01', description: 'UPI-ACME TRADERS-ACME@OKHDFC PAYMENT FOR INV-00012', reference: '0000412345678901', deposit: '25000.00', withdrawal: '0.00', balance: '35000.00' },
      { line: 7, date: '2026-11-02', description: 'NEFT DR-SUPPLIER LTD', reference: 'N306262111', deposit: '0.00', withdrawal: '12500.50', balance: '22499.50' },
      { line: 9, date: '2026-11-03', description: 'CHQ DEP 123456', reference: '123456', deposit: '1000.00', withdrawal: '0.00', balance: '23499.50' },
    ]);
    expect(iso(rows[0].valueDate)).toBe('2026-11-01');
    // Opening balance, the repeated header, the summary title and its total line.
    expect(skipped).toBe(4);
  });

  it('reads one amount column by its sign, Cr/Dr tag or Dr/Cr column', () => {
    const sheet = [
      ['Posting Date', 'Details', 'Amount', 'Dr/Cr', 'Balance'],
      ['2026-11-01', 'Interest', '120.00', 'CR', '5,120.00'],
      ['2026-11-02', 'Charges', '59.00', 'DR', '5,061.00'],
    ];
    const { rows } = readStatementRows(sheet, 1, suggestStatementMapping(sheet[0]), 'DMY');
    expect(rows.map((r) => [r.deposit.toFixed(2), r.withdrawal.toFixed(2)])).toEqual([
      ['120.00', '0.00'],
      ['0.00', '59.00'],
    ]);
    const signed = [
      ['Date', 'Description', 'Amount'],
      ['01/11/2026', 'Refund', '+250'],
      ['02/11/2026', 'Card', '-99.00'],
      ['03/11/2026', 'Salary', '45,000.00 Cr'],
    ];
    expect(readStatementRows(signed, 1, suggestStatementMapping(signed[0]), 'DMY').rows.map((r) => [r.deposit.toFixed(2), r.withdrawal.toFixed(2)])).toEqual([
      ['250.00', '0.00'],
      ['0.00', '99.00'],
      ['45000.00', '0.00'],
    ]);
  });

  it('refuses rows among the transactions that do not read', () => {
    const sheet = [
      ['Date', 'Narration', 'Withdrawal', 'Deposit', 'Balance'],
      ['01/11/2026', 'One', '', '100.00', '100.00'],
      ['32/11/2026', 'Bad date', '', '50.00', '150.00'],
      ['02/11/2026', 'Bad amount', 'abc', '', '150.00'],
      ['03/11/2026', 'Both', '10.00', '20.00', '160.00'],
      ['', 'No date', '', '5.00', '165.00'],
      ['04/11/2026', 'Two', '', '10.00', '175.00'],
    ];
    expect(readStatementRows(sheet, 1, suggestStatementMapping(sheet[0]), 'DMY').problems).toEqual([
      'Line 3: "32/11/2026" is not a date the mapping reads.',
      'Line 4: the amount is not a number.',
      'Line 5: it has both money in and money out.',
      'Line 6: it has money but no date.',
    ]);
  });
});

describe('statementKeys', () => {
  it('gives each transaction the same key every import, counting identical lines', () => {
    const sheet = [
      ['Date', 'Narration', 'Withdrawal', 'Deposit'],
      ['01/11/2026', 'UPI RECEIPT', '', '500.00'],
      ['01/11/2026', 'UPI RECEIPT', '', '500.00'],
      ['02/11/2026', 'UPI RECEIPT', '', '500.00'],
    ];
    const { rows } = readStatementRows(sheet, 1, suggestStatementMapping(sheet[0]), 'DMY');
    const keys = statementKeys(rows);
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys[0].split('#')[0]).toBe(keys[1].split('#')[0]);
    expect(keys.map((k) => k.split('#')[1])).toEqual(['1', '2', '1']);
    expect(statementKeys(rows)).toEqual(keys);
    expect(statementKeys(rows.slice(0, 1))).toEqual([keys[0]]);
  });
});
