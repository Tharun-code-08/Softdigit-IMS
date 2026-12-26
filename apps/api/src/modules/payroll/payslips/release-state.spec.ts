import { parseDay } from '../pay-lines';
import { fileProblemOf, fileStateOf, myPayslips, releasesOf } from './release-state';

type Row = Parameters<typeof myPayslips>[0][number];
const row = (more: Partial<Row> = {}): Row => ({
  employeeId: 'asha', runId: 'run-1', payslipId: 'slip-1', month: parseDay('2027-01-01'), version: 1, releasedAt: new Date('2027-02-04T10:00:00Z'), takenBackAt: null, openedAt: null, fileTries: 1, fileProblem: null,
  file: { id: 'file' }, printed: { type: 'MONTHLY' }, ...more,
});
const AT = new Date('2027-02-05T10:00:00Z');

describe('how the payslips of a run stand', () => {
  const january = { employeeId: 'asha', month: parseDay('2027-01-01') };

  it('says nothing was given out, or which version and when', () => {
    expect(releasesOf([])(january)).toEqual({ released: null, version: 0, file: null, opened: null });
    expect(releasesOf([row({ openedAt: AT })])(january)).toEqual({ released: '2027-02-04T10:00:00.000Z', version: 1, file: 'READY', opened: AT.toISOString() });
  });

  it('counts the newest version, whatever comes first', () => {
    const [first, second] = [row({ takenBackAt: AT }), row({ version: 2, file: null })];
    for (const versions of [[first, second], [second, first]]) expect(releasesOf(versions)(january)).toMatchObject({ version: 2, file: 'MAKING' });
    expect(releasesOf([first])(january)).toEqual({ released: null, version: 1, file: null, opened: null });
  });

  it('keeps the people and the months apart', () => {
    const of = releasesOf([row()]);
    expect([of({ ...january, employeeId: 'bala' }).version, of({ ...january, month: parseDay('2026-12-01') }).version]).toEqual([0, 0]);
  });

  it('names a PDF that does not come', () => expect([1, 2, 3].map((fileTries) => fileStateOf({ file: null, fileTries, fileProblem: null }))).toEqual(['MAKING', 'MAKING', 'LATE']));

  it('says at once what the company has to put right, and nothing more once the PDF is there', () => {
    expect([429, 403, 409, undefined].map(fileProblemOf)).toEqual(['STORAGE_FULL', 'NO_SUBSCRIPTION', null, null]);
    expect([null, { id: 'file' }].map((file) => fileStateOf({ file, fileTries: 1, fileProblem: 'STORAGE_FULL' }))).toEqual(['STORAGE_FULL', 'READY']);
  });
});

describe('the payslips in the HR app', () => {
  const list = (rows: Row[], isInRun = true) => myPayslips(rows, () => isInRun);

  it('are new until they are opened', () => {
    expect(list([row()])).toEqual([{ id: 'slip-1', month: '2027-01', status: 'NEW', title: null }]);
    expect(list([row({ openedAt: AT })])).toMatchObject([{ status: 'READY' }]);
  });

  it('show once the PDF is there', () => expect(list([row({ file: null })])).toEqual([]));

  it('are being corrected from the moment they are taken back until the next PDF is there', () => {
    const first = row({ takenBackAt: AT, openedAt: AT });
    expect(list([first])).toMatchObject([{ status: 'BEING_CORRECTED' }]);
    expect(list([first, row({ version: 2, file: null })])).toMatchObject([{ status: 'BEING_CORRECTED' }]);
    expect(list([first, row({ version: 2 })])).toMatchObject([{ status: 'NEW' }]);
  });

  it('go when the person was left out of the run', () => expect(list([row({ takenBackAt: AT })], false)).toEqual([]));

  it('say when it is not the pay of the month, the newest month first', () => {
    const extra = row({ runId: 'run-2', payslipId: 'slip-2', printed: { type: 'EXTRA' }, releasedAt: AT });
    const february = row({ runId: 'run-3', payslipId: 'slip-3', month: parseDay('2027-02-01'), printed: { type: 'LEAVER' } });
    expect(list([row(), extra, february]).map(({ id, title }) => [id, title])).toEqual([['slip-3', 'Final pay'], ['slip-2', 'Extra pay'], ['slip-1', null]]);
  });

  it('are the 24 newest', () => {
    const many = Array.from({ length: 30 }, (_, i) => row({ runId: `run-${i}`, payslipId: `slip-${i}`, month: new Date(Date.UTC(2027, i, 1)) }));
    const shown = list(many);
    expect([shown.length, shown[0].id, shown.at(-1)!.id]).toEqual([24, 'slip-29', 'slip-6']);
  });
});
