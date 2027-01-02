import { paperRule, type AppFile, type FileRule, type PickedKind } from '@/lib/files/file-kinds';

/** What the server of HR takes. What a file is stands in lib/files/file-kinds, for the whole app. */
export { fileOf, formatSize, isPicture, pictureUri } from '@/lib/files/file-kinds';
export type HrFile = AppFile;

const PAPER = paperRule(5);
export const HR_RULES: Record<PickedKind, FileRule> = {
  xlsx: { most: 2 * 1024 * 1024, wrong: 'Choose an Excel file that ends in .xlsx.', tooLarge: 'This file is larger than 2 MB. Split it into two.' },
  pdf: PAPER,
  photo: PAPER,
};
