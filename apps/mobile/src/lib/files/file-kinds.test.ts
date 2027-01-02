import { describe, expect, it } from 'vitest';
import { COMMENT_FILE, COMMENT_FOLDERS, fileOf, formatSize, isPicture, isTooLarge, nameInHeader, nextName, paperRule, pickedLabel, pickedProblem, pictureUri, typeOfName, XLSX_TYPE } from './file-kinds';

const bytesOf = (text: string) => new TextEncoder().encode(text);
const MB = 1024 * 1024;

describe('a file of the server', () => {
  it('has the kind that its name says', () => {
    expect(['payslips-2027-01.zip', 'pf.TXT', 'late.xlsx', 'late.csv', 'contract.pdf', 'id-proof.jpg', 'id-proof.png'].map(typeOfName)).toEqual([
      'application/zip', 'text/plain', XLSX_TYPE, 'text/csv', 'application/pdf', 'image/jpeg', 'image/png',
    ]);
    expect(['file', 'run.exe', ''].map(typeOfName)).toEqual(Array(3).fill('application/octet-stream'));
  });

  it('has a name that the phone can write', () => {
    expect(fileOf('../late 2026/12.csv', 'a').name).toBe('late 2026-12.csv');
  });

  it('takes its name from the answer', () => {
    expect(nameInHeader('attachment; filename="opening-balances-2027-01-01.xlsx"')).toBe('opening-balances-2027-01-01.xlsx');
    expect(nameInHeader('inline; filename=payslip.pdf; size=3')).toBe('payslip.pdf');
    for (const header of [undefined, null, 'attachment', 'attachment; filename=""']) expect(nameInHeader(header)).toBeNull();
  });

  it('takes a name with other letters than English ones, and the plain one where that cannot be read', () => {
    expect(nameInHeader("attachment; filename*=UTF-8''slip%20%E0%AE%95%20%28two%29.pdf")).toBe('slip க (two).pdf');
    expect(nameInHeader(`attachment; filename="slip.pdf"; filename*=UTF-8''slip%20%E2%82%B9.pdf`)).toBe('slip ₹.pdf');
    expect(nameInHeader(`attachment; filename="slip.pdf"; filename*=UTF-8''slip%E2%82.pdf`)).toBe('slip.pdf');
    expect(nameInHeader("attachment; filename*=UTF-8''%E2%82")).toBeNull();
  });

  it('is shown from the memory when it is a picture', () => {
    // Longer than one part, and with every byte there is.
    const content = Uint8Array.from({ length: 20_001 }, (_, at) => at % 256);
    const picture = fileOf('id-proof.jpg', content);
    expect(isPicture(picture)).toBe(true);
    expect(pictureUri(picture)).toBe(`data:image/jpeg;base64,${Buffer.from(content).toString('base64')}`);
    expect(isPicture(fileOf('contract.pdf', content))).toBe(false);
  });
});

describe('a file that was picked', () => {
  const rule = paperRule(5);

  it('goes by its first bytes, whatever the phone calls it', () => {
    expect(pickedProblem('xlsx', bytesOf('PK\u0003\u0004…'), rule)).toBeNull();
    expect(pickedProblem('pdf', bytesOf('%PDF-1.7'), rule)).toBeNull();
    expect(pickedProblem('photo', Uint8Array.of(0xff, 0xd8, 0xff, 0xe0), rule)).toBeNull();
    expect(pickedProblem('photo', bytesOf('RIFF….WEBP'), rule)).toBe('Choose a PDF, JPEG or PNG file.');
    expect(pickedProblem('pdf', new Uint8Array(), rule)).toBe('Choose a PDF, JPEG or PNG file.');
  });

  it('is no larger than the server takes', () => {
    expect([isTooLarge(rule, 5 * MB), isTooLarge(rule, 5 * MB + 1), isTooLarge(rule, 0)]).toEqual([false, true, false]);
    // Only its beginning was read.
    expect(pickedProblem('pdf', bytesOf('%PDF-1.7'), rule, 5 * MB + 1)).toBe('This file is larger than 5 MB. Choose a smaller one.');
  });

  it('may be larger with a comment', () => {
    expect([isTooLarge(COMMENT_FILE, 15 * MB), isTooLarge(COMMENT_FILE, 15 * MB + 1)]).toEqual([false, true]);
    expect(COMMENT_FILE.tooLarge).toBe('This file is larger than 15 MB. Choose a smaller one.');
    // Opening a file empties its folder, and must not take away one that is still to be sent.
    expect(COMMENT_FOLDERS.picked.startsWith(COMMENT_FOLDERS.opened)).toBe(false);
  });

  it('is named by its kind and its size', () => {
    expect([pickedLabel('xlsx', 86_016), pickedLabel('photo', 1_258_291), formatSize(12)]).toEqual(['Excel file, 84 KB', 'Photo, 1.2 MB', '1 KB']);
  });

  it('has a name of its own beside the others', () => {
    expect([nextName('photo', []), nextName('photo', ['photo-1.jpg', 'photo-3.png']), nextName('photo', ['photo-1.jpg', 'photo-2.jpg']), nextName('document', ['photo-1.jpg'])]).toEqual(['photo-1', 'photo-2', 'photo-3', 'document-1']);
  });
});
