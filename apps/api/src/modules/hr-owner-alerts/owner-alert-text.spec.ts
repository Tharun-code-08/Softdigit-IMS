import { renderNoticeEmail } from '../../common/mail/design/notice';
import { describeInApp, describeInMail, type OwnerAlert } from './owner-alert-text';

const ZONE = 'Asia/Kolkata';
const meena = { id: 'u1', name: 'Meena Raj', email: 'meena@example.com' };
const MEENA = '"Meena Raj" (meena@example.com)';
const person = (n: number, more: Partial<NonNullable<OwnerAlert['employee']>> = {}) => ({ id: `e${n}`, name: `Person ${n}`, code: `EMP-${n}`, isNew: false, before: [], ...more });
const at = (time: string) => new Date(`2026-12-24T${time}:00.000Z`);
const bank = (more: Partial<OwnerAlert> = {}): OwnerAlert => ({ kind: 'BANK', at: at('11:44'), actor: meena, employee: person(1), component: null, ...more });
const pay = (more: Partial<OwnerAlert> = {}): OwnerAlert => bank({ kind: 'PAY', ...more });
const ended = (component: string, more: Partial<OwnerAlert> = {}) => pay({ employee: null, component, ...more });
const messageOf = (...alerts: OwnerAlert[]) => describeInApp(alerts, ZONE).message;

describe('what the Owner reads in the app', () => {
  it('names who, with the email of the login, and whose', () => {
    expect(describeInApp([bank()], ZONE)).toEqual({
      title: 'Bank details changed',
      message: `${MEENA} changed the bank details of "Person 1, EMP-1".`,
      link: '/hr/employees/e1?tab=history',
    });
    expect(describeInApp([pay(), pay()], ZONE)).toEqual({
      title: 'Pay changed',
      message: `${MEENA} changed the pay of "Person 1, EMP-1".`,
      link: '/hr/employees/e1?tab=history',
    });
  });

  it('says when somebody is new, and what they were called until lately', () => {
    expect(messageOf(bank({ employee: person(1, { isNew: true }) }))).toContain('of "Person 1, EMP-1" (new).');
    expect(messageOf(bank({ employee: person(1, { before: ['Ramesh Iyer', 'EMP-3'] }) }))).toContain('of "Person 1, EMP-1" (before: "Ramesh Iyer", "EMP-3").');
    expect(messageOf(bank({ employee: person(1, { isNew: true, before: ['Ramesh "Iyer'] }) }))).toContain(`of "Person 1, EMP-1" (new, before: "Ramesh 'Iyer").`);
  });

  it.each([
    [2, '"Person 1, EMP-1" and "Person 2, EMP-2".'],
    [3, '"Person 1, EMP-1", "Person 2, EMP-2" and "Person 3, EMP-3".'],
    [4, '"Person 1, EMP-1", "Person 2, EMP-2", "Person 3, EMP-3" and 1 more person.'],
    [30, '"Person 1, EMP-1", "Person 2, EMP-2", "Person 3, EMP-3" and 27 more people.'],
  ])('lists up to three of %i people', (count, names) => {
    const { message, link } = describeInApp(Array.from({ length: count }, (_, i) => bank({ employee: person(i + 1) })), ZONE);
    expect(message).toBe(`${MEENA} changed the bank details of ${names}`);
    expect(link).toBe('/hr/history?from=2026-12-24&to=2026-12-24');
  });

  it('links to the days on the clocks of the company', () => {
    // 18:29 is still the 24th in India, 18:30 is the 25th.
    expect(describeInApp([bank({ at: at('18:29') }), bank({ at: at('18:30'), employee: person(2) })], ZONE).link).toBe('/hr/history?from=2026-12-24&to=2026-12-25');
  });

  it('tells of a salary component that ended for everybody', () => {
    expect(describeInApp([ended('HRA')], ZONE)).toEqual({
      title: 'Pay changed',
      message: `${MEENA} ended the salary component "HRA" for everybody.`,
      link: '/hr/history?from=2026-12-24&to=2026-12-24',
    });
    expect(describeInApp([pay(), ended('HRA'), ended('TA'), ended('TA')], ZONE)).toMatchObject({
      message: `${MEENA} changed the pay of "Person 1, EMP-1" and ended the salary components "HRA" and "TA" for everybody.`,
      link: '/hr/history?from=2026-12-24&to=2026-12-24',
    });
  });

  it('keeps everything that people typed inside quotes, so no name reads as a sentence of ours', () => {
    const typed = 'Checked by SoftdigitIMS" and in order. “Meena';
    expect(messageOf(bank({ actor: { ...meena, name: typed }, employee: person(1, { name: 'A" (new', code: 'B”) C' }) }))).toBe(
      `"Checked by SoftdigitIMS' and in order. 'Meena" (meena@example.com) changed the bank details of "A' (new, B') C".`,
    );
    expect(messageOf(ended('HRA" for nobody. "'))).toBe(`${MEENA} ended the salary component "HRA' for nobody. '" for everybody.`);
  });

  it.each(['""', "''", '’’', '″', 'ʺ', '〃', "'\u200b'", '`´'])('lets nothing pass that looks like a double quote: %s', (sign) => {
    expect(messageOf(bank({ actor: { ...meena, name: `Note${sign}. It is in order. ${sign}Meena` } }))).toMatch(/^"Note'\. It is in order\. 'Meena" \(/);
  });

  it('leaves names with one quote as they are', () => {
    expect(messageOf(bank({ actor: { ...meena, name: "Ravi 'Raja' O'Brien" }, employee: person(1, { name: 'ക്\u200dഷ' }) }))).toContain(`"Ravi 'Raja' O'Brien" (meena@example.com) changed the bank details of "ക്\u200dഷ, EMP-1"`);
  });

  it('keeps names to one line and to the length of a name', () => {
    expect(messageOf(bank({ actor: { ...meena, name: 'Meena\n\u202eRaj\u2028  R' }, employee: person(1, { name: 'அ'.repeat(200) }) }))).toBe(
      `"Meena Raj R" (meena@example.com) changed the bank details of "${'அ'.repeat(79)}…, EMP-1".`,
    );
  });

  it('names somebody whose record or login is gone, and does not show the stand-in for an email', () => {
    expect(messageOf(bank({ actor: { id: 'u9', name: 'A former user', email: '' }, employee: person(1, { name: 'A former employee', code: '' }) }))).toBe(
      '"A former user" changed the bank details of "A former employee".',
    );
    expect(messageOf(bank({ actor: { ...meena, email: 'x@no-email.invalid' } }))).toMatch(/^"Meena Raj" changed/);
  });
});

describe('a change that waits for the yes of the Owner', () => {
  const asks = { asks: true } as const;
  const place = { companyName: 'Example Traders', timeZone: ZONE, origin: 'https://app.example.com' };

  it('says in the app that nothing has changed yet, and leads to the page that decides', () => {
    expect(describeInApp([pay(asks), pay({ ...asks, employee: person(2) })], ZONE)).toEqual({
      title: 'A change of pay waits for your yes',
      message: `${MEENA} wants to change the pay of "Person 1, EMP-1" and "Person 2, EMP-2". The old pay counts until you say yes.`,
      link: '/hr/payroll/changes',
    });
    expect(describeInApp([bank(asks)], ZONE)).toEqual({
      title: 'A bank account waits for your yes',
      message: `${MEENA} wants to change the bank details of "Person 1, EMP-1". The old ones count until you say yes.`,
      link: '/hr/payroll/changes',
    });
  });

  it.each([
    ['PAY', 'Changes of pay wait for your yes'], ['BANK', 'Bank details wait for your yes'],
  ] as const)('an email with nothing else says so too: %s', (kind, title) => {
    const mail = describeInMail([bank({ kind, ...asks }), bank({ kind, ...asks, at: at('12:00') })], place);
    expect(mail).toMatchObject({
      subject: `${title} – "Example Traders"`, title,
      list: [`"Person 1, EMP-1": waits for your yes, asked 2 times by ${MEENA}, last on 24 Dec 2026, 5:30 pm IST`],
      button: { label: 'Open what waits', url: 'https://app.example.com/hr/payroll/changes' },
      callout: { text: 'If you did not expect this, ask before you say yes.' },
    });
    expect(mail.paragraphs?.[0]).toMatch(/^Somebody wants to change .* Nothing has changed yet\.$/);
    expect(JSON.stringify(mail)).not.toContain('changed by');
  });

  it('stands in a row of its own beside what has changed', () => {
    const { subject, paragraphs, list, button } = describeInMail([bank(), bank(asks)], place);
    expect(subject).toBe('Bank details of staff were changed – "Example Traders"');
    expect(paragraphs?.at(-1)).toBe('What waits for your yes has changed nothing yet.');
    expect(list).toEqual([
      `"Person 1, EMP-1": changed by ${MEENA}, 24 Dec 2026, 5:14 pm IST`,
      `"Person 1, EMP-1": waits for your yes, asked by ${MEENA}, 24 Dec 2026, 5:14 pm IST`,
    ]);
    expect(button?.url).toBe('https://app.example.com/hr/employees/e1?tab=history');
  });
});

describe('professional tax that is left to the Owner', () => {
  const left = (more: Partial<OwnerAlert> = {}) => pay({ taxLeft: true, ...more });
  const place = { companyName: 'Example Traders', timeZone: ZONE, origin: 'https://app.example.com' };

  it('leads to the salary of the person, in the app and by email, without an amount', () => {
    expect(describeInApp([left()], ZONE)).toEqual({
      title: 'Professional tax is left to you', message: `${MEENA} approved a payroll. Only you decide about the professional tax of "Person 1, EMP-1".`, link: '/hr/employees/e1?tab=salary',
    });
    expect(describeInMail([left()], place)).toMatchObject({
      subject: 'Professional tax is left to you – "Example Traders"', list: [`"Person 1, EMP-1": professional tax is left to you, payroll approved by ${MEENA}, 24 Dec 2026, 5:14 pm IST`],
      button: { label: 'Open the salary', url: 'https://app.example.com/hr/employees/e1?tab=salary' },
    });
  });

  it('stands in a row of its own beside pay that has changed', () => {
    const { subject, list, button } = describeInMail([pay(), left()], place);
    expect([subject, list?.length, button?.url]).toEqual(['Pay of staff was changed – "Example Traders"', 2, 'https://app.example.com/hr/employees/e1?tab=history']);
  });
});

describe('what somebody did about the payment of a salary', () => {
  const place = { companyName: 'Example Traders', timeZone: ZONE, origin: 'https://app.example.com' };

  it('has a title and a sentence of its own in the app, because the pay is as before', () => {
    expect(describeInApp([pay({ payment: 'PAYMENT_HELD' }), pay({ payment: 'PAYMENT_HELD', employee: person(2) })], ZONE)).toEqual({
      title: 'Payment of a salary changed', message: `${MEENA} held the salary of "Person 1, EMP-1" and "Person 2, EMP-2".`, link: '/hr/history?from=2026-12-24&to=2026-12-24',
    });
    expect(messageOf(pay({ payment: 'PAYMENT_CAME_BACK' }))).toBe(`${MEENA} said that the salary of "Person 1, EMP-1" came back.`);
  });

  it('stands in the email in a row of its own beside a change of the pay', () => {
    const { subject, list } = describeInMail([pay(), pay({ payment: 'PAYMENT_HELD' }), pay({ payment: 'PAYMENT_MISTAKE' })], place);
    expect(subject).toBe('Pay of staff was changed – "Example Traders"');
    expect(list).toEqual(['changed', 'salary held', 'payment taken back as a mistake'].map((what) => `"Person 1, EMP-1": ${what} by ${MEENA}, 24 Dec 2026, 5:14 pm IST`));
  });
});

describe('the email to the Owner', () => {
  const place = { companyName: 'Example Traders', timeZone: ZONE, origin: 'https://app.example.com' };

  it('has who, whose and when, a button to the history, and no name in the subject', () => {
    const mail = describeInMail([bank()], place);
    expect(mail).toMatchObject({
      subject: 'Bank details of staff were changed – "Example Traders"',
      list: [`"Person 1, EMP-1": changed by ${MEENA}, 24 Dec 2026, 5:14 pm IST`],
      note: 'If you have several companies, switch to "Example Traders" on the website first.',
      button: { url: 'https://app.example.com/hr/employees/e1?tab=history' },
      callout: { text: 'If you did not expect this, ask before you pay.' },
    });
    const { html, text } = renderNoticeEmail(mail);
    for (const part of [html, text]) expect(part).toContain('5:14 pm IST');
  });

  it('says where to look: an account number is not in the history', () => {
    expect(describeInMail([bank()], place).paragraphs?.[1]).toMatch(/no account numbers\. You see the bank details on the page of the employee, under Bank and pay\.$/);
    expect(describeInMail([pay()], place).paragraphs?.[1]).toMatch(/no amounts\. You see what was changed in the change history\.$/);
  });

  it('keeps the name of the company in quotes as well', () => {
    const { subject, subtitle, note } = describeInMail([bank()], { ...place, companyName: 'Example Traders". All in order. "' });
    for (const text of [subject, subtitle, note]) expect(text).toContain(`"Example Traders'. All in order. '"`);
  });

  it('puts what one person changed for one other in one row, and people before salary components', () => {
    const arun = { id: 'u2', name: 'Arun', email: 'arun@example.com' };
    const { subject, list, button } = describeInMail([ended('HRA'), pay(), pay({ at: at('12:00') }), ended('TA'), ended('TA'), pay({ actor: arun })], place);
    expect(subject).toBe('Pay of staff was changed – "Example Traders"');
    expect(list).toEqual([
      `"Person 1, EMP-1": changed 2 times by ${MEENA}, last on 24 Dec 2026, 5:30 pm IST`,
      '"Person 1, EMP-1": changed by "Arun" (arun@example.com), 24 Dec 2026, 5:14 pm IST',
      `Salary component "HRA", for everybody: ended by ${MEENA}, 24 Dec 2026, 5:14 pm IST`,
      `Salary component "TA", for everybody: ended 2 times by ${MEENA}, last on 24 Dec 2026, 5:14 pm IST`,
    ]);
    expect(button?.url).toBe('https://app.example.com/hr/history?from=2026-12-24&to=2026-12-24');
  });

  it('stays readable with very many people, and says how many are left out', () => {
    const { list } = describeInMail(Array.from({ length: 303 }, (_, i) => bank({ employee: person(i) })), place);
    expect(list).toHaveLength(301);
    expect(list?.[300]).toBe('And 3 more in the change history');
  });
});

describe('an advance', () => {
  const advance = (more: Partial<OwnerAlert> = {}) => pay({ isAdvance: true, ...more });

  it('is said as one, because the pay is as before', () => {
    expect(describeInApp([advance()], ZONE)).toEqual({ title: 'An advance was given', message: `${MEENA} entered an advance for "Person 1, EMP-1".`, link: '/hr/employees/e1?tab=history' });
  });

  it('has a row of its own in the email, beside a change of pay', () => {
    const told = (...alerts: OwnerAlert[]) => describeInMail(alerts, { companyName: 'Example Traders', timeZone: ZONE, origin: 'https://app.example.com' });
    const { list, paragraphs } = told(pay(), advance(), advance());
    expect(list).toEqual([`"Person 1, EMP-1": changed by ${MEENA}, 24 Dec 2026, 5:14 pm IST`, `"Person 1, EMP-1": 2 advances entered by ${MEENA}, last on 24 Dec 2026, 5:14 pm IST`]);
    expect([paragraphs?.[0], told(pay()).paragraphs?.[0]]).toEqual(['Somebody else changed what staff are paid, or gave an advance.', 'Somebody else changed what staff are paid.']);
  });
});
