import type { Response } from 'express';
import { toCsv } from '../../data-import/import-files';

/** Answers with a file to keep. Not stored on the way: it holds people's details. */
export function sendCsv(response: Response, fileName: string, rows: (string | number | null)[][]): void {
  response.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${fileName}"`, 'Cache-Control': 'no-store' });
  response.send(toCsv(rows));
}
