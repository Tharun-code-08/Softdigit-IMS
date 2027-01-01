import { describe, expect, it } from 'vitest';
import type { PayslipRelease } from './pay-types';
import { approved, slip } from './run-fixtures';
import type { FullPayslip } from './run-types';
import { hiddenInZip, isMaking, isOut, isReady, peopleOf, releasedText, releaseOf, releaseView, releaseWords } from './slip-release';

const given = (more: Partial<PayslipRelease> = {}): PayslipRelease => ({ released: '2027-02-04T05:00:00.000Z', version: 1, file: 'READY', opened: null, ...more });
const asha = slip('1', 'Asha Rao', { release: given() });
const bala = slip('2', 'Bala Kumar');
const late = slip('2', 'Bala Kumar', { id: 'p2-dec', month: '2026-12' });
const view = (payslips: FullPayslip[], ticked: string[] = []) => releaseView(approved({ payslips }), new Set(ticked));

describe('giving out payslips', () => {
  it('goes by what the server says of each', () => {
    expect([isOut(asha), isOut(bala), isReady(asha), isReady(bala)]).toEqual([true, false, true, false]);
    // Taken back: the file of before is not the payslip that counts.
    expect([isReady(slip('1', 'x', { release: given({ released: null }) })), isMaking(slip('1', 'x', { release: given({ file: 'MAKING' }) })), releaseOf(bala)]).toEqual([false, true, { released: null, version: 0, file: null, opened: null }]);
  });

  it('means everybody who has none yet, or the people who are ticked with all of theirs', () => {
    const all = view([asha, bala, late, slip('3', 'Devi Nair')]);
    expect([all.title, all.label, all.toRelease.map(({ id }) => id)]).toEqual(['1 of 4 payslips are released', 'Release all', ['p2', 'p2-dec', 'p3']]);
    const some = view([asha, bala, late, slip('3', 'Devi Nair')], ['2']);
    expect([some.label, some.toRelease.map(({ id }) => id), peopleOf(some.toRelease)]).toEqual(['Release 2', ['p2', 'p2-dec'], ['2']]);
    expect([view([asha]).isAllOut, view([asha]).title, view([asha], ['1']).toRelease]).toEqual([true, 'All payslips are released', []]);
  });

  it('says who sees what by it', () => {
    expect(releaseWords([bala], '2027-01')).toEqual({ title: 'Release the payslips of 1 person?', text: 'They see their payslip for January 2027 in the HR app as soon as its PDF is made. When the run is sent back, the payslips are taken back too.' });
    expect(releaseWords([bala, late, asha], '2027-01').title).toBe('Release the payslips of 2 people?');
    expect(releaseWords([bala, late], '2027-01').text).toContain('also those for an earlier month.');
    expect([releasedText(1), releasedText(3)]).toEqual(['1 payslip released', '3 payslips released']);
  });
});

it('all PDFs together say to the Owner whose pay nobody else gets', () => {
  const said = (more: Parameters<typeof approved>[0], isOwner = true) => hiddenInZip(approved(more), isOwner);
  expect(said({ hiddenSinceCount: 1 })).toBe('The file with all PDFs also has the pay of 1 person that only you see now.');
  expect([said({}), said({ hiddenSinceCount: 1 }, false), said({ hiddenSinceCount: 1, ownerOnly: true })]).toEqual([null, null, null]);
});

it('all PDFs can be shared once none is being made any more, without those that do not come', () => {
  const second = (file: PayslipRelease['file']) => slip('2', 'Bala Kumar', { release: given({ file }) });
  expect([view([bala]).zip, view([asha, second('READY')]).zip, view([asha, second('MAKING')]).zip, view([asha, second('LATE')]).zip, view([second('STORAGE_FULL')]).zip]).toEqual([
    null, { label: 'Share all PDFs', isReady: true, isWaiting: false }, { label: 'Share all PDFs', isReady: false, isWaiting: true }, { label: 'Share 1 of 2 PDFs', isReady: true, isWaiting: false }, { label: 'Share all PDFs', isReady: false, isWaiting: false },
  ]);
});
