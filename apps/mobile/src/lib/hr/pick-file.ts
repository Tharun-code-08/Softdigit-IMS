import { pickExcel, pickPdf as pickAnyPdf, pickPhoto as pickAnyPhoto, type Picked } from '@/lib/files/pick-file';
import { HR_RULES } from '@/lib/hr/file-kinds';

/** What is picked for HR: a list from Excel, or the scan of a paper. An Excel file or a PDF is read where it lies, so there is no copy of it on the phone. */
export { dropPicked, formWith, removePickedCopies, UPLOAD_MS, type Picked, type PickedFile } from '@/lib/files/pick-file';

export const pickExcelFile = (): Promise<Picked> => pickExcel({ rule: HR_RULES.xlsx });
export const pickPdf = (): Promise<Picked> => pickAnyPdf({ rule: HR_RULES.pdf });
export const pickPhoto = (from: 'camera' | 'gallery'): Promise<Picked> => pickAnyPhoto(from, { rule: HR_RULES.photo });
