import { describeError, refusalDetails } from '@/lib/errors';

/** A list of people from Excel, which the server checks before it saves it. The website's features/hr/import. */

/** The most people in one file. */
export const MOST_IN_FILE = 500;

export type ImportProblem = { column: string | null; code: string; text: string; kind: 'ERROR' | 'WARNING' };
/** `row` as Excel counts it. */
export type ImportRow = { row: number; name: string | null; employeeCode: string | null; problems: ImportProblem[] };
export type CheckedFile = {
  /** Names this file and this result. It goes back with the save. */
  checked: string;
  people: number;
  errors: number;
  warnings: number;
  /** Every row, in the order of the file. */
  rows: ImportRow[];
};

export type ProblemLine = { id: string; kind: ImportProblem['kind']; where: string; text: string };
/** One line for each problem, in the order of the file: "Row 7, Priya Raman, Joining day". */
export const problemLines = (rows: readonly ImportRow[], onlyErrors: boolean): ProblemLine[] =>
  rows.flatMap(({ row, name, problems }) =>
    problems.flatMap(({ kind, column, text }, index) =>
      onlyErrors && kind !== 'ERROR' ? [] : [{ id: `${row}-${index}`, kind, where: [row === 1 && !name ? 'The whole file' : `Row ${row}, ${name ?? 'No name'}`, column].filter(Boolean).join(', '), text }],
    ),
  );

/** The new result that comes with a refusal, when something changed here between the check and the save. Nobody was saved. */
export function checkedAgain<Checked extends CheckedFile>(error: unknown): Checked | null {
  const { checked } = refusalDetails(error) as { checked?: Checked };
  return describeError(error).code === 'CHECK_AGAIN' && typeof checked?.checked === 'string' ? checked : null;
}
