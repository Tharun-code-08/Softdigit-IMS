import { describe, expect, it } from 'vitest';
import { fileOf, formatSize, isPicture, isTooLarge, nameInHeader, pickedLabel, pickedProblem, pictureUri, tooLargeText, typeOfName, XLSX_TYPE } from './file-kinds';

const bytesOf = (text: string) => new TextEncoder().encode(text);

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
  it('goes by its first bytes, whatever the phone calls it', () => {
    expect(pickedProblem('xlsx', bytesOf('PK\u0003\u0004…'))).toBeNull();
    expect(pickedProblem('xlsx', bytesOf('Name,Number'))).toBe('Choose an Excel file that ends in .xlsx.');
    expect(pickedProblem('pdf', bytesOf('%PDF-1.7'))).toBeNull();
    expect(pickedProblem('photo', Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBeNull();
    expect(pickedProblem('photo', bytesOf('RIFF….WEBP'))).toBe('Choose a PDF, JPEG or PNG file.');
    expect(pickedProblem('pdf', new Uint8Array())).toBe('Choose a PDF, JPEG or PNG file.');
  });

  it('is no larger than the server takes', () => {
    const MB = 1024 * 1024;
    expect([isTooLarge('xlsx', 2 * MB), isTooLarge('xlsx', 2 * MB + 1), isTooLarge('photo', 5 * MB), isTooLarge('pdf', 5 * MB + 1), isTooLarge('pdf', 0)]).toEqual([false, true, false, true, false]);
    expect([tooLargeText('xlsx'), tooLargeText('photo')]).toEqual(['This file is larger than 2 MB. Split it into two.', 'This file is larger than 5 MB. Choose a smaller one.']);
  });

  it('is named by its kind and its size', () => {
    expect([pickedLabel('xlsx', 86_016), pickedLabel('photo', 1_258_291), formatSize(12)]).toEqual(['Excel file, 84 KB', 'Photo, 1.2 MB', '1 KB']);
  });
});
