import type { PayslipVersion } from '@prisma/client';
import { monthText } from '../pay-months';
import type { KeptPayslip } from './kept-payslip';

/** What the pages and the HR app say about payslips that were given out. No database here. */

type Row = Pick<PayslipVersion, 'employeeId' | 'runId' | 'month' | 'version' | 'releasedAt' | 'takenBackAt' | 'openedAt' | 'fileTries' | 'fileProblem'> & { file: unknown };

/** After so many tries the page says that there is a problem with the PDF. It is tried again all the same. */
const TRIES_BEFORE_WORRY = 3;

/** What keeps a file out of the store of the company. The file is made as soon as it is put right. */
export type FileProblem = 'STORAGE_FULL' | 'NO_SUBSCRIPTION';
export type FileState = 'READY' | 'MAKING' | 'LATE' | FileProblem;
export function fileStateOf({ file, fileTries, fileProblem }: Pick<Row, 'file' | 'fileTries' | 'fileProblem'>): FileState {
  if (file) return 'READY';
  return (fileProblem as FileProblem | null) ?? (fileTries >= TRIES_BEFORE_WORRY ? 'LATE' : 'MAKING');
}
/** By the status with which the store refuses a file. */
export const fileProblemOf = (status: number | undefined): FileProblem | null => (status === 429 ? 'STORAGE_FULL' : status === 403 ? 'NO_SUBSCRIPTION' : null);

/** `version`: 0 when it was never given out. `released`: null when it is not given out, or was taken back. */
export type Release = { released: string | null; version: number; file: FileState | null; opened: string | null };

const placeOf = ({ employeeId, month }: { employeeId: string; month: Date }) => `${employeeId} ${monthText(month)}`;

/** Of the versions of one run: how each payslip stands. */
export function releasesOf(versions: readonly Row[]): (payslip: { employeeId: string; month: Date }) => Release {
  const newest = new Map<string, Row>();
  for (const version of versions) if (version.version > (newest.get(placeOf(version))?.version ?? 0)) newest.set(placeOf(version), version);
  return (payslip) => {
    const last = newest.get(placeOf(payslip));
    if (!last || last.takenBackAt) return { released: null, version: last?.version ?? 0, file: null, opened: null };
    return { released: last.releasedAt.toISOString(), version: last.version, file: fileStateOf(last), opened: last.openedAt?.toISOString() ?? null };
  };
}

export type MyStatus = 'NEW' | 'READY' | 'BEING_CORRECTED';
export type MyPayslip = { id: string; month: string; status: MyStatus; title: string | null };
type MyRow = Row & Pick<PayslipVersion, 'payslipId'> & { printed: unknown };

/** The app shows so many. */
const NEWEST = 24;
const TITLES: Record<KeptPayslip['type'], string | null> = { MONTHLY: null, LEAVER: 'Final pay', EXTRA: 'Extra pay' };

/** Null: the person does not see it, or not yet. A payslip shows with its PDF, and a second version is a correction until then. */
export function myStatusOf({ version, takenBackAt, file, openedAt }: Pick<Row, 'version' | 'takenBackAt' | 'file' | 'openedAt'>, isInRun: boolean): MyStatus | null {
  if (takenBackAt) return isInRun ? 'BEING_CORRECTED' : null;
  if (!file) return version > 1 ? 'BEING_CORRECTED' : null;
  return openedAt ? 'READY' : 'NEW';
}

/** One line for each run and month, the newest month first. `isInRun`: whether the run still has a payslip there. */
export function myPayslips(versions: readonly MyRow[], isInRun: (row: MyRow) => boolean): MyPayslip[] {
  const newest = new Map<string, MyRow>();
  for (const row of versions) {
    const key = `${row.runId} ${monthText(row.month)}`;
    if (row.version > (newest.get(key)?.version ?? 0)) newest.set(key, row);
  }
  return [...newest.values()]
    .sort((a, b) => b.month.getTime() - a.month.getTime() || b.releasedAt.getTime() - a.releasedAt.getTime())
    .flatMap((row) => {
      const status = myStatusOf(row, isInRun(row));
      return status ? [{ id: row.payslipId, month: monthText(row.month), status, title: TITLES[(row.printed as KeptPayslip).type] }] : [];
    })
    .slice(0, NEWEST);
}
