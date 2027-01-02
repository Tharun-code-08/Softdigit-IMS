import { classifyFile, MAX_FILE_BYTES, MAX_FILES, refusedName, safeFileName } from './file-rules';
import { RECORD_KINDS } from './record-kinds';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const WEBP = Buffer.from('RIFF0000WEBPVP8 ', 'ascii');
const PDF = Buffer.from('%PDF-1.7\n', 'ascii');

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { getResponse(): { code?: string } }).getResponse().code;
  }
  return 'ACCEPTED';
};

describe('file rules', () => {
  it('has the agreed limits', () => {
    expect(MAX_FILE_BYTES).toBe(15 * 1024 * 1024);
    expect(MAX_FILES).toBe(10);
  });

  it.each(['invoice.pdf.exe', 'RUN.EXE', 'a.svg', 'page.html', 'page.HTM', 'macro.vbs', 'app.apk', 'setup.exe.', 'run.exe '])(
    'refuses the name %s',
    (name) => expect(refusedName(name)).toBe(true),
  );

  it.each(['run.pif', 'run.vbe', 'run.wsh', 'run.wsc', 'run.scf', 'patch.msp', 'app.jnlp', 'tool.psm1', 'logo.svgz', 'page.shtml', 'page.mht', 'page.mhtml', 'page.xht'])(
    'also refuses the name %s',
    (name) => expect(refusedName(name)).toBe(true),
  );

  it.each(['quote.pdf', 'sheet.xlsx', 'video.mp4', 'archive.zip', 'README', 'site.html.txt'])('allows the name %s', (name) =>
    expect(refusedName(name)).toBe(false),
  );

  it('is not slowed down by a name made to slow it', () => {
    const name = `run.exe${'\t.'.repeat(50_000)}x${' '.repeat(100_000)}`;
    const before = Date.now();
    expect(refusedName(name)).toBe(false);
    expect(refusedName(`run.exe${'\t.'.repeat(100_000)}`)).toBe(true);
    expect(Date.now() - before).toBeLessThan(500);
  });

  it('refuses a blocked ending whatever the bytes are', () => {
    expect(codeOf(() => classifyFile(PDF, 'invoice.pdf.exe'))).toBe('FILE_TYPE_REFUSED');
  });

  it.each([
    ['a Windows program', Buffer.from('MZ\x90\x00')],
    ['a Linux program', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02])],
    ['a script', Buffer.from('#!/bin/sh\n')],
    ['a Mac program', Buffer.from([0xcf, 0xfa, 0xed, 0xfe])],
    ['a Java class', Buffer.from([0xca, 0xfe, 0xba, 0xbe])],
  ])('refuses %s named like a photo', (_what, bytes) => {
    expect(codeOf(() => classifyFile(bytes, 'photo.jpg'))).toBe('FILE_TYPE_REFUSED');
  });

  it.each([
    ['PHOTO.JPG', JPEG, 'image/jpeg', 'image'],
    ['photo.png', PNG, 'image/png', 'image'],
    ['photo.webp', WEBP, 'image/webp', 'image'],
    ['quote.pdf', PDF, 'application/pdf', 'pdf'],
  ] as const)('previews %s by its bytes', (name, bytes, contentType, preview) => {
    expect(classifyFile(bytes, name)).toEqual({ contentType, preview });
  });

  it('takes HTML renamed to .pdf as a plain download', () => {
    expect(classifyFile(Buffer.from('<html><script>alert(1)</script></html>'), 'quote.pdf')).toEqual({
      contentType: 'application/octet-stream',
      preview: null,
    });
  });

  it('takes a name with no extension', () => {
    expect(classifyFile(Buffer.from('notes'), 'README')).toEqual({ contentType: 'application/octet-stream', preview: null });
  });

  it('refuses an empty file', () => {
    expect(codeOf(() => classifyFile(Buffer.alloc(0), 'empty.txt'))).toBe('EMPTY_FILE');
  });

  it('takes 15 MB and refuses one byte more', () => {
    expect(codeOf(() => classifyFile(Buffer.alloc(MAX_FILE_BYTES), 'big.bin'))).toBe('ACCEPTED');
    expect(codeOf(() => classifyFile(Buffer.alloc(MAX_FILE_BYTES + 1), 'big.bin'))).toBe('FILE_TOO_LARGE');
  });

  it('keeps a Tamil name and strips a path', () => {
    expect(safeFileName('a/b/ரசீது.pdf')).toBe('ரசீது.pdf');
    expect(safeFileName('C:\\Users\\me\\scan.pdf')).toBe('scan.pdf');
  });

  it('removes control characters and quotes, and keeps names to 200', () => {
    expect(safeFileName('a\u0000b\r\n"c".pdf')).toBe('abc.pdf');
    expect(safeFileName('x'.repeat(300) + '.pdf')).toHaveLength(200);
    expect(safeFileName('x'.repeat(300) + '.pdf').endsWith('.pdf')).toBe(true);
    expect(safeFileName('  ..  ')).toBe('file');
    // A right-to-left override would make a program's name read like a photo's.
    expect(safeFileName('photo\u202Egpj.txt')).toBe('photogpj.txt');
  });
});

describe('record kinds', () => {
  it('uses the permission and module of each record', () => {
    expect(RECORD_KINDS).toEqual({
      'material-requests': { type: 'MATERIAL_REQUEST', permission: 'shop:read', orPermission: 'material_request:read', module: 'purchase-orders' },
      'purchase-orders': { type: 'PURCHASE_ORDER', permission: 'purchase_order:read', module: 'purchase-orders' },
      'goods-receipts': { type: 'GOODS_RECEIPT', permission: 'goods_receipt:read', module: 'goods-receipts' },
      products: { type: 'PRODUCT', permission: 'product:read', module: 'products' },
      'goods-issues': { type: 'GOODS_ISSUE', permission: 'goods_issue:read', module: 'goods-issues' },
      'returns/supplier': { type: 'SUPPLIER_RETURN', permission: 'shop:read', module: 'returns' },
      'stock-transfers': { type: 'STOCK_TRANSFER', permission: 'stock_transfer:read', module: 'stock-transfers' },
      stocktakes: { type: 'STOCKTAKE', permission: 'shop:read', orPermission: 'stock:read', module: 'warehouse' },
      'sales-quotations': { type: 'SALES_QUOTATION', permission: 'shop:read', module: 'sales-quotations' },
      'sales-orders': { type: 'SALES_ORDER', permission: 'shop:read', module: 'sales' },
      'delivery-notes': { type: 'DELIVERY_NOTE', permission: 'shop:read', module: 'dispatch' },
      'crm/leads': { type: 'LEAD', permission: 'crm_lead:read', module: 'crm' },
      'crm/complaints': { type: 'TICKET', permission: 'crm_lead:read', module: 'crm' },
      'crm/deals': { type: 'DEAL', permission: 'crm_lead:read', module: 'crm' },
      'supplier-bills': { type: 'SUPPLIER_BILL', permission: 'shop:read', module: 'supplier-bills' },
      // Damage reports belong to no module.
      'damaged-stock': { type: 'DAMAGED_STOCK', permission: 'damage:read' },
    });
  });
});
