import { describe, expect, it } from 'vitest';
import { attachedTurn, boldSegments, fileKind, fileProblem, historyForApi, mimeFor } from './assistant';

describe('Ask AI helpers (AI-6)', () => {
  it('sends only the last twelve turns, with only the fields the API takes', () => {
    const turns = Array.from({ length: 15 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', text: `t${i}`, ...(i === 14 ? { sig: 's' } : {}), extra: 1 }));
    const out = historyForApi(turns);
    expect(out).toHaveLength(12);
    expect(out[0]).toEqual({ role: 'assistant', text: 't3' });
    expect(out[11]).toEqual({ role: 'user', text: 't14', sig: 's' });
  });

  it('turns **bold** and WhatsApp *bold* into pieces, leaving other stars alone', () => {
    expect(boldSegments('Total: **₹1,200** now')).toEqual([{ text: 'Total: ', bold: false }, { text: '₹1,200', bold: true }, { text: ' now', bold: false }]);
    expect(boldSegments('💰 *Record a payment*\nok')).toEqual([{ text: '💰 ', bold: false }, { text: 'Record a payment', bold: true }, { text: '\nok', bold: false }]);
    expect(boldSegments('2 * 3 = 6')).toEqual([{ text: '2 * 3 = 6', bold: false }]);
  });

  it('knows what a picked file is', () => {
    expect(fileKind('items.XLSX')).toBe('spreadsheet');
    expect(fileKind('bill.jpg')).toBe('photo');
    expect(fileKind('IMG_001', 'image/png')).toBe('photo');
    expect(fileKind('scan.pdf')).toBe('pdf');
    expect(fileKind('notes.txt')).toBeNull();
    expect(mimeFor('items.csv')).toBe('text/csv');
    expect(mimeFor('bill.jpg', 'image/heic')).toBe('image/heic');
  });

  it('says why a file cannot be sent', () => {
    expect(fileProblem({ name: 'items.csv', size: 1000 }, false)).toBeNull();
    expect(fileProblem({ name: 'bill.jpg', size: 1000 }, true)).toBeNull();
    expect(fileProblem({ name: 'bill.jpg', size: 1000 }, false)).toContain('isn’t set up yet');
    expect(fileProblem({ name: 'bill.jpg', size: 6 * 1024 * 1024 }, true)).toBe('Photos can be up to 5 MB.');
    expect(fileProblem({ name: 'scan.pdf', size: 11 * 1024 * 1024 }, true)).toBe('PDFs can be up to 10 MB.');
    expect(fileProblem({ name: 'notes.txt' }, true)).toContain('Excel or CSV');
  });

  it('writes the user’s turn for a file', () => {
    expect(attachedTurn('bill.jpg', '')).toBe('Attached bill.jpg');
    expect(attachedTurn('bill.jpg', 'receive this')).toBe('receive this\n(Attached bill.jpg)');
  });
});
