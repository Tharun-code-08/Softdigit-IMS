import {
  capText,
  escapeHtml,
  isAutoSubmitted,
  isBlockedAttachment,
  replyReferences,
  safeAttachmentName,
  stripSubjectPrefixes,
  subjectKey,
} from './mail-inbound.rules';

/** Mail plan slice 4: what is kept from received mail, and how it is matched to a conversation. */
describe('attachments', () => {
  it('never keeps files that run when opened, whatever they pretend to be', () => {
    for (const [name, type] of [
      ['setup.exe', 'application/octet-stream'], ['invoice.pdf.exe', 'application/pdf'], ['Report.JS', 'text/plain'], ['run.bat', undefined],
      ['macro.vbs', 'text/plain'], ['installer.msi', undefined], ['shortcut.lnk', undefined], ['tool', 'application/x-msdownload'], ['x.bin', 'Application/X-SH; charset=utf-8'],
    ] as const) {
      expect([name, isBlockedAttachment(name, type)]).toEqual([name, true]);
    }
  });

  it('keeps ordinary documents', () => {
    for (const name of ['po.pdf', 'prices.xlsx', 'photo.JPG', 'notes.txt', 'drawing.dwg', 'archive.zip', 'executive-summary.docx', undefined]) {
      expect([name, isBlockedAttachment(name, 'application/octet-stream')]).toEqual([name, false]);
    }
  });

  it('makes a filename safe to store and show', () => {
    expect(safeAttachmentName('PO 1042.pdf', 0)).toBe('PO 1042.pdf');
    expect(safeAttachmentName('../../etc/passwd', 0)).toBe('_.._etc_passwd');
    expect(safeAttachmentName('C:\\Users\\x\\po.pdf', 0)).toBe('C_Users_x_po.pdf');
    expect(safeAttachmentName('bad\u0000na<me>.pdf', 0)).toBe('badname.pdf');
    expect(safeAttachmentName('', 2)).toBe('attachment-3');
    expect(safeAttachmentName(undefined, 0)).toBe('attachment-1');
    expect(safeAttachmentName(`${'a'.repeat(300)}.pdf`, 0)).toHaveLength(120);
  });
});

describe('subjects', () => {
  it('drops reply and forward prefixes in any language or number', () => {
    expect(stripSubjectPrefixes('Re: RE: Fwd: Quotation SQ-7')).toBe('Quotation SQ-7');
    expect(stripSubjectPrefixes('AW: WG: Angebot')).toBe('Angebot');
    expect(stripSubjectPrefixes('RE[2]:   Price list')).toBe('Price list');
    expect(stripSubjectPrefixes('  Reorder   request ')).toBe('Reorder request');
    expect(stripSubjectPrefixes('Regarding the order')).toBe('Regarding the order');
    expect(stripSubjectPrefixes(undefined)).toBe('');
  });

  it('compares subjects without case or prefixes', () => {
    expect(subjectKey('RE: Quotation SQ-7')).toBe(subjectKey('quotation sq-7'));
    expect(subjectKey('Quotation SQ-7')).not.toBe(subjectKey('Quotation SQ-8'));
  });
});

describe('replyReferences', () => {
  it('lists what a message answers, nearest first, with the id Amazon gave our own mail', () => {
    const refs = replyReferences('<0109018f-abc-000000@ap-south-1.amazonses.com>', ['<first@customer.test>', '<0109018f-abc-000000@ap-south-1.amazonses.com>']);
    expect(refs).toEqual([
      { header: '<0109018f-abc-000000@ap-south-1.amazonses.com>', id: '0109018f-abc-000000' },
      { header: '<first@customer.test>', id: 'first' },
    ]);
  });

  it('reads a References header given as one string, and ignores what is not a message id', () => {
    expect(replyReferences(undefined, '<a@x.test> <b@x.test>').map((ref) => ref.header)).toEqual(['<a@x.test>', '<b@x.test>']);
    expect(replyReferences('not an id', undefined)).toEqual([]);
    expect(replyReferences(undefined, undefined)).toEqual([]);
  });
});

describe('bodies and headers', () => {
  it('cuts an oversized body and says so', () => {
    expect(capText('hello', 10)).toEqual({ text: 'hello', truncated: false });
    expect(capText('hello world', 5)).toEqual({ text: 'hello', truncated: true });
    expect(capText(false, 5)).toEqual({ text: null, truncated: false });
    expect(capText(undefined, 5)).toEqual({ text: null, truncated: false });
  });

  it('recognises a message a program sent', () => {
    const headers = (map: Record<string, string>) => (name: string) => map[name];
    expect(isAutoSubmitted(headers({ 'auto-submitted': 'auto-replied' }))).toBe(true);
    expect(isAutoSubmitted(headers({ precedence: 'bulk' }))).toBe(true);
    expect(isAutoSubmitted(headers({ 'x-autoreply': 'yes' }))).toBe(true);
    expect(isAutoSubmitted(headers({ 'auto-submitted': 'no' }))).toBe(false);
    expect(isAutoSubmitted(headers({}))).toBe(false);
  });

  it('escapes text placed into a page', () => {
    expect(escapeHtml('<b>"A & B"</b>')).toBe('&lt;b&gt;&quot;A &amp; B&quot;&lt;/b&gt;');
  });
});
