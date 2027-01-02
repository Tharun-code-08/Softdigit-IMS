import { expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ pick: vi.fn(async () => null) }));
vi.mock('@/lib/files/pick-file', () => ({ pickExcel: h.pick, pickPdf: h.pick, pickPhoto: h.pick, dropPicked: vi.fn(), formWith: vi.fn(), removePickedCopies: vi.fn(), UPLOAD_MS: 1 }));

import { NotSentError } from '@/lib/errors';
import { HR_RULES } from './file-kinds';
import { pickExcelFile, pickPdf, pickPhoto } from './pick-file';
import { saveEnd } from './save-problem';

it('a file for HR has the limits of its server, and no folder: no copy of it lies on the phone', async () => {
  await pickExcelFile();
  await pickPdf();
  await pickPhoto('camera');
  expect(h.pick.mock.calls).toEqual([[{ rule: HR_RULES.xlsx }], [{ rule: HR_RULES.pdf }], ['camera', { rule: HR_RULES.photo }]]);
});

it('a scan that is gone before it was sent is not saved, so nobody has to wonder', () => {
  expect(saveEnd(new NotSentError('The file is not there any more. Choose it again.'))).toBe('REFUSED');
});
