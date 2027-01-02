import { expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ share: vi.fn(async () => undefined), open: vi.fn(async () => undefined), remove: vi.fn() }));
vi.mock('@/lib/files/share-file', () => ({ shareFile: h.share, openFile: h.open, removeFiles: h.remove, saveFile: vi.fn() }));

import { HR_FILES_FOLDER, isPersonalCacheEntry } from '@/lib/auth/sign-out-rules';
import { openHrFile, removeHrFiles, shareHrFile } from './share-file';

it('a file of HR goes through the folder of HR, which a sign-out takes away', async () => {
  const contract = { name: 'contract.pdf', mimeType: 'application/pdf', content: '%PDF-1.7' };
  await shareHrFile(contract);
  await openHrFile(contract);
  removeHrFiles();
  expect([h.share.mock.calls, h.open.mock.calls, h.remove.mock.calls]).toEqual([[[contract, HR_FILES_FOLDER]], [[contract, HR_FILES_FOLDER]], [[HR_FILES_FOLDER]]]);
  expect(isPersonalCacheEntry(HR_FILES_FOLDER, true)).toBe(true);
});
