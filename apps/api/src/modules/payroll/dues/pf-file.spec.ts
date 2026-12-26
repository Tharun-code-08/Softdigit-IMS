import { Prisma } from '@prisma/client';
import { payMonth } from '../month-pay';
import { parseDay } from '../pay-lines';
import { arrearsOf, isSplitAnew, type PfAmounts, type PfArrearsPerson, type PfMonthPerson } from './pf-fields';
import { PF_LAYOUT, pfArrearsFile, pfMonthFile, type PfFile, type PfLayout } from './pf-file';

const november = payMonth(2026, 11);
const PENSION_PERCENT = 8.33;

type Numbers<T> = { [K in keyof T]?: T[K] extends Prisma.Decimal ? number | string : T[K] };
const amounts = (all: Record<keyof PfAmounts, number | string>) =>
  Object.fromEntries(Object.entries(all).map(([key, amount]) => [key, new Prisma.Decimal(amount)])) as PfAmounts;

/** 15,000 a month, all basic, with 2 unpaid days of 30. */
function person({ gross = '14000', employeeId = 'meena', name = 'MEENA R', uan = '000000000001', joiningDate = null, exitDate = null, unpaidDays = 2, ...more }: Numbers<PfMonthPerson> = {}): PfMonthPerson {
  return {
    employeeId, name, uan, joiningDate, exitDate, unpaidDays, gross: new Prisma.Decimal(gross),
    ...amounts({ pfWages: 14000, pensionWages: 14000, insuranceWages: 14000, employeeShare: 1680, pensionPart: 1166, employerShare: 514, ...more }),
  };
}
const nothing = { gross: 0, pfWages: 0, pensionWages: 0, insuranceWages: 0, employeeShare: 0, pensionPart: 0, employerShare: 0 };
const other = (more: Numbers<PfMonthPerson> = {}) => person({ employeeId: 'bala', name: 'BALA S', uan: '000000000002', ...more });

const file = (people: PfMonthPerson[], month = november, layout?: PfLayout) => pfMonthFile(people, month, PENSION_PERCENT, layout);
/** The fields of the first line. */
const fields = ({ text }: PfFile) => text!.split(PF_LAYOUT.lineEnd)[0].split(PF_LAYOUT.separator);
const codes = ({ text, stops, warnings }: PfFile) => ({ made: text !== null, stops: stops.map(({ code }) => code), warnings: warnings.map(({ code }) => code) });
const stopped = (...stops: string[]) => ({ made: false, stops, warnings: [] });
const made = (...warnings: string[]) => ({ made: true, stops: [], warnings });

describe('the PF file of a month', () => {
  it('has 11 fields for a person, without a heading', () => {
    expect(file([person()])).toEqual({
      text: '000000000001#~#MEENA R#~#14000#~#14000#~#14000#~#14000#~#1680#~#1166#~#514#~#2#~#0\r\n', stops: [], warnings: [],
    });
  });

  it('has a line for each person, in the order they come', () => {
    expect(file([other(), person()]).text!.split('\r\n').map((line) => line.slice(0, 12))).toEqual(['000000000002', '000000000001', '']);
  });

  it('takes the separator and the line end that a portal wants', () => {
    expect(file([person()], november, { separator: '#~#', lineEnd: '#~#\n' }).text).toBe('000000000001#~#MEENA R#~#14000#~#14000#~#14000#~#14000#~#1680#~#1166#~#514#~#2#~#0#~#\n');
  });

  it('rounds the whole pay to the rupee, half up', () => {
    const gross = (amount: string) => fields(file([person({ gross: amount })]))[2];
    expect([gross('18250.34'), gross('18250.49'), gross('18250.50')]).toEqual(['18250', '18250', '18251']);
    // The PF wages were rounded in the same way, so they are not above it.
    expect(codes(file([person({ gross: '13999.50' })]))).toEqual(made());
    expect(codes(file([person({ gross: '13999.49' })]))).toEqual(stopped('PF_ABOVE_GROSS'));
  });

  it('shows the ceiling when the employee pays on more than the employer', () => {
    const full = person({ gross: 40000, pfWages: 25000, pensionWages: 25000, insuranceWages: 25000, employeeShare: 4800, pensionPart: 2083, employerShare: 917, unpaidDays: 0 });
    expect(fields(file([full])).slice(2)).toEqual(['40000', '25000', '25000', '25000', '4800', '2083', '917', '0', '0']);
  });

  it('takes somebody on full pay who is not in the pension scheme, with each of the wages in its place', () => {
    const without = person({ gross: 45000, pfWages: 40000, pensionWages: 0, insuranceWages: 25000, employeeShare: 4800, pensionPart: 0, employerShare: 4800, unpaidDays: 0 });
    expect(file([without]).text).toBe('000000000001#~#MEENA R#~#45000#~#40000#~#0#~#25000#~#4800#~#0#~#4800#~#0#~#0\r\n');
  });
});

describe('unpaid days in the PF file', () => {
  const days = (more: Numbers<PfMonthPerson>, month = november) => fields(file([person(more)], month))[9];

  it('are whole: a half is cut off, and HR hears of it', () => {
    expect([days({ unpaidDays: 2.5 }), days({ unpaidDays: 0.5 }), days({ unpaidDays: 29.5 })]).toEqual(['2', '0', '29']);
    expect(file([person({ unpaidDays: 2.5 })]).warnings).toEqual([
      { code: 'HALF_DAY', employeeId: 'meena', name: 'MEENA R', text: 'MEENA R has 2.5 unpaid days. The file says 2, because it has no half days.' },
    ]);
  });

  it('are all days of the month when there are no wages, however long it is', () => {
    expect(days({ ...nothing, unpaidDays: 30 })).toBe('30');
    expect(days({ ...nothing, unpaidDays: 31 }, payMonth(2026, 12))).toBe('31');
    expect(days({ ...nothing, unpaidDays: 28 }, payMonth(2027, 2))).toBe('28');
    expect(days({ ...nothing, unpaidDays: 29 }, payMonth(2028, 2))).toBe('29');
    // Joined on the 18th and got nothing for the 13 days from then on.
    const joiner = person({ ...nothing, joiningDate: parseDay('2026-11-18'), unpaidDays: 12.5 });
    expect(fields(file([joiner]))[9]).toBe('30');
    expect(codes(file([joiner]))).toEqual(made());
  });

  it('do not hold the days before joining', () => {
    const joiner = { gross: 7800, pfWages: 7800, pensionWages: 7800, insuranceWages: 7800, employeeShare: 936, pensionPart: 650, employerShare: 286, joiningDate: parseDay('2026-11-18') };
    expect(days({ ...joiner, unpaidDays: 0 })).toBe('0');
    expect(codes(file([person({ ...joiner, unpaidDays: 13 })]))).toEqual(made());
    expect(file([person({ ...joiner, unpaidDays: 17 })]).stops).toEqual([
      { code: 'UNPAID_DAYS', employeeId: 'meena', name: 'MEENA R', text: 'The unpaid days of MEENA R must be from 0 to 13, the days of employment in this month.' },
    ]);
  });

  it('cannot be below 0 or no number', () => {
    expect(codes(file([person({ unpaidDays: -1 })]))).toEqual(stopped('UNPAID_DAYS'));
    expect(file([person({ unpaidDays: Number.NaN })]).text).toBeNull();
  });
});

describe('who can be in the PF file', () => {
  it('leaves out somebody without a UAN and names them', () => {
    const without = file([person(), other({ uan: null })]);
    expect(without.text!.split('\r\n')).toHaveLength(2);
    expect(without.warnings).toEqual([{ code: 'NO_UAN', employeeId: 'bala', name: 'BALA S', text: 'BALA S has no UAN and is not in the file.' }]);
    // Nothing else is said about somebody who is not in it.
    expect(codes(file([person(), other({ uan: '', name: '', unpaidDays: 99 })]))).toEqual(made('NO_UAN'));
  });

  it('is not made for nobody', () => {
    expect(file([])).toEqual({ text: null, stops: [{ code: 'NOBODY', employeeId: null, name: null, text: 'There is nobody for this file.' }], warnings: [] });
    expect(codes(file([person({ uan: null })]))).toEqual({ made: false, stops: ['NOBODY'], warnings: ['NO_UAN'] });
  });

  it('needs 12 digits, and each UAN once', () => {
    for (const uan of ['00000000001', '0000000000011', '00000000000A', ' 000000000001']) expect(codes(file([person({ uan })]))).toEqual(stopped('UAN_FORM'));
    const twice = file([person(), other({ uan: '000000000001' })]);
    expect(twice.text).toBeNull();
    expect(twice.stops.map(({ code, employeeId }) => [code, employeeId])).toEqual([['UAN_TWICE', 'meena'], ['UAN_TWICE', 'bala']]);
  });

  it('needs a day of employment in the month, the first and the last one included', () => {
    const employed = (joined: string | null, left: string | null) => codes(file([person({ joiningDate: joined ? parseDay(joined) : null, exitDate: left ? parseDay(left) : null, unpaidDays: 0 })]));
    expect(employed('2026-11-30', null)).toEqual(made());
    expect(employed(null, '2026-11-01')).toEqual(made());
    expect(employed('2026-12-01', null)).toEqual(stopped('NOT_EMPLOYED'));
    expect(employed(null, '2026-10-31')).toEqual(stopped('NOT_EMPLOYED'));
  });
});

describe('names in the PF file', () => {
  const name = (text: string) => file([person({ name: text })]);

  it('stand as they are, with single spaces', () => {
    expect(fields(name('  Meena \t R.\r\n'))[1]).toBe('Meena R.');
    expect(codes(name('Meena R.'))).toEqual(made());
  });

  it('cannot hold a sign of the separator or a control sign', () => {
    for (const text of ['MEENA #~# R', 'MEENA#', 'MEENA~R', 'MEENA\u0000R']) expect(codes(name(text)).stops).toEqual(['NAME_SIGN']);
    // Another separator has other signs.
    expect(codes(file([person({ name: 'MEENA, R' })], november, { separator: ',', lineEnd: '\n' })).stops).toEqual(['NAME_SIGN']);
  });

  it('cannot be empty', () => expect(codes(name('  '))).toEqual(stopped('NO_NAME')));

  it('give a warning when they have other letters or signs', () => {
    for (const text of ['MEENA-R', "D'MEENA", 'MEENA 2', 'மீனா', 'JOSÉ']) expect(codes(name(text))).toEqual(made('NAME_UNUSUAL'));
  });
});

describe('the amounts in the PF file', () => {
  const check = (more: Numbers<PfMonthPerson>) => codes(file([person(more)]));

  it('are whole rupees from 0 on', () => {
    expect(check({ employeeShare: '1680.50' })).toEqual(stopped('NOT_WHOLE'));
    expect(check({ employerShare: -1 })).toEqual(stopped('NOT_WHOLE'));
  });

  it('go down from the whole pay over the PF wages to the pension wages', () => {
    expect(check({ gross: 13999 })).toEqual(stopped('PF_ABOVE_GROSS'));
    expect(check({ pensionWages: 14001 })).toEqual(stopped('PENSION_WAGES_ABOVE_PF'));
  });

  it('have a pension part of at most the rounded percentage', () => {
    // 8.33% of 14,000 is 1,166.20, and of 25,000 it is 2,082.50.
    expect(check({ pensionPart: 1167 })).toEqual(stopped('PENSION_PART_TOO_HIGH'));
    const ceiling = { gross: 25000, pfWages: 25000, pensionWages: 25000 };
    expect(check({ ...ceiling, pensionPart: 2083 })).toEqual(made());
    expect(check({ ...ceiling, pensionPart: 2084 })).toEqual(stopped('PENSION_PART_TOO_HIGH'));
  });

  it('are checked with the percentage of the month', () => {
    expect(codes(pfMonthFile([person({ pensionPart: 1400 })], november, 10))).toEqual(made());
  });

  it('say everything that is wrong at once', () => {
    expect(codes(file([person({ gross: 100, unpaidDays: 31 }), other({ uan: '7' })]))).toEqual(stopped('UNPAID_DAYS', 'PF_ABOVE_GROSS', 'UAN_FORM'));
  });
});

describe('the PF file of arrears', () => {
  /** A raise from 15,000 to 16,000: 1,920 less 1,800, and 1,333 less 1,250. */
  const arrears = ({ employeeId = 'meena', name = 'MEENA R', uan = '000000000001', ...more }: Numbers<PfArrearsPerson> = {}): PfArrearsPerson =>
    ({ employeeId, name, uan, ...amounts({ pfWages: 1000, pensionWages: 1000, insuranceWages: 1000, employeeShare: 120, pensionPart: 83, employerShare: 37, ...more }) });
  const arrearsFile = (...people: PfArrearsPerson[]) => pfArrearsFile(people, PENSION_PERCENT);

  it('has 8 fields, with the share of the employer before the pension part', () => {
    expect(arrearsFile(arrears())).toEqual({ text: '000000000001#~#MEENA R#~#1000#~#1000#~#1000#~#120#~#37#~#83\r\n', stops: [], warnings: [] });
    expect(pfArrearsFile([arrears()], PENSION_PERCENT, { separator: '#~#', lineEnd: '\n' }).text).toBe('000000000001#~#MEENA R#~#1000#~#1000#~#1000#~#120#~#37#~#83\n');
  });

  it('has each of the wages in its place', () => {
    const different = arrears({ pfWages: 3000, pensionWages: 1000, insuranceWages: 2000, employeeShare: 360, pensionPart: 83, employerShare: 277 });
    expect(arrearsFile(different).text).toBe('000000000001#~#MEENA R#~#3000#~#1000#~#2000#~#360#~#277#~#83\r\n');
  });

  it('has the same rules for people, names and whole amounts', () => {
    expect(codes(arrearsFile())).toEqual(stopped('NOBODY'));
    expect(codes(arrearsFile(arrears(), arrears({ employeeId: 'bala', uan: null })))).toEqual(made('NO_UAN'));
    expect(codes(arrearsFile(arrears({ uan: '1' })))).toEqual(stopped('UAN_FORM'));
    expect(codes(arrearsFile(arrears(), arrears()))).toEqual(stopped('UAN_TWICE', 'UAN_TWICE'));
    expect(codes(arrearsFile(arrears({ name: 'MEENA#R' }))).stops).toEqual(['NAME_SIGN']);
    expect(codes(arrearsFile(arrears({ employeeShare: -120 })))).toEqual(stopped('NOT_WHOLE'));
  });

  it('only warns about the pension, because two rounded amounts can differ by a rupee more', () => {
    // 8.33% of 16,206 is 1,350 and of 16,200 it is 1,349, but of the 6 between them it is 0.
    expect(codes(arrearsFile(arrears({ pfWages: 6, pensionWages: 6, insuranceWages: 6, employeeShare: 1, pensionPart: 1, employerShare: 0 })))).toEqual(made('PENSION_PART_TOO_HIGH'));
    expect(codes(arrearsFile(arrears({ pensionWages: 1001 })))).toEqual(made('PENSION_WAGES_ABOVE_PF'));
  });
});

describe('the arrears of a person', () => {
  const month = (wages: number, employeeShare: number, pensionPart: number, employerShare: number) =>
    amounts({ pfWages: wages, pensionWages: wages, insuranceWages: wages, employeeShare, pensionPart, employerShare });
  const at15000 = month(15000, 1800, 1250, 550);
  const at16000 = month(16000, 1920, 1333, 587);
  const at16200 = month(16200, 1944, 1349, 595);
  // A rupee more: the pension part is rounded up, and the share of the employer is a rupee lower.
  const at16201 = month(16201, 1944, 1350, 594);
  const numbers = (all: PfAmounts) => Object.fromEntries(Object.entries(all).map(([key, amount]) => [key, amount.toNumber()]));
  const wages = (amount: number) => ({ pfWages: amount, pensionWages: amount, insuranceWages: amount });

  it('are the new amounts less those that were filed, and never below 0', () => {
    const rupee = arrearsOf([{ now: at16201, filed: at16200 }]);
    expect(numbers(rupee)).toEqual({ ...wages(1), employeeShare: 0, pensionPart: 1, employerShare: 0 });
    const { text, stops } = pfArrearsFile([{ employeeId: 'meena', name: 'MEENA R', uan: '000000000001', ...rupee }], PENSION_PERCENT);
    expect({ text, stops }).toEqual({ text: '000000000001#~#MEENA R#~#1#~#1#~#1#~#0#~#0#~#1\r\n', stops: [] });
  });

  it('are cut at 0 in each month before the months are added up', () => {
    expect(numbers(arrearsOf([{ now: at16201, filed: at16200 }, { now: at16000, filed: at15000 }]))).toEqual({ ...wages(1001), employeeShare: 120, pensionPart: 84, employerShare: 37 });
    // A month that is lower now takes nothing from the other one.
    expect(numbers(arrearsOf([{ now: at15000, filed: at16000 }, { now: at16000, filed: at15000 }]))).toEqual({ ...wages(1000), employeeShare: 120, pensionPart: 83, employerShare: 37 });
  });

  it('have nothing of a share that only went over to the other one, and only what is paid more beside it', () => {
    // 18,000: 1,499 of the 2,160 are for the pension, or nothing. 19,000: 2,280, of which 1,583.
    const none = (all: PfAmounts) => ({ ...all, pensionWages: new Prisma.Decimal(0), pensionPart: new Prisma.Decimal(0), employerShare: all.pensionPart.add(all.employerShare) });
    const [at18000, at19000] = [month(18000, 2160, 1499, 661), month(19000, 2280, 1583, 697)];
    for (const [now, filed] of [[none(at18000), at18000], [at18000, none(at18000)]]) {
      expect(isSplitAnew({ now, filed })).toBe(true);
      expect(numbers(arrearsOf([{ now, filed }]))).toEqual({ ...wages(0), employeeShare: 0, pensionPart: 0, employerShare: 0 });
    }
    expect(numbers(arrearsOf([{ now: none(at19000), filed: at18000 }]))).toEqual({ ...wages(1000), pensionWages: 0, employeeShare: 120, pensionPart: 0, employerShare: 120 });
    // 120 more, split as 1,583 to 697.
    expect(numbers(arrearsOf([{ now: at19000, filed: none(at18000) }]))).toEqual({ ...wages(1000), employeeShare: 120, pensionPart: 83, employerShare: 37 });
    expect([isSplitAnew({ now: at16201, filed: at16200 }), isSplitAnew({ now: at19000, filed: at18000 })]).toEqual([false, false]);
  });

  it('are 0 without a month', () => expect(numbers(arrearsOf([]))).toEqual({ ...wages(0), employeeShare: 0, pensionPart: 0, employerShare: 0 }));
});
