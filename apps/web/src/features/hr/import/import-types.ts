/** The answers of the import addresses, as planned. */
export type ImportProblem = { column: string | null; code: string; text: string; kind: 'ERROR' | 'WARNING' };
/** `row` as Excel counts it. */
export type ImportRow = { row: number; name: string | null; employeeCode: string | null; problems: ImportProblem[] };
export type Checked = {
  /** Names this file and this result. It goes back with the save. */
  checked: string;
  people: number;
  errors: number;
  warnings: number;
  newDepartments: string[];
  /** Every row, in the order of the file. */
  rows: ImportRow[];
};
export type Saved = { people: number; departments: number; firstCode: string; lastCode: string };
/** `key` is made once for each checked file, so pressing Save twice adds nobody twice. */
export type SaveImport = { file: File; checked: string; key: string };
