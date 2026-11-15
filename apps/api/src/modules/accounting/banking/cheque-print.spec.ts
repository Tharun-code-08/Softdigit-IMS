import { chequeFigures, type ChequeTemplateView, CTS_2010_LAYOUT, indianNumberInWords, renderChequeHtml, rupeesInWords } from './cheque-print';

const template = (t: Partial<ChequeTemplateView> = {}): ChequeTemplateView => ({
  paper: 'CHEQUE',
  widthMm: 202,
  heightMm: 92,
  offsetXMm: 0,
  offsetYMm: 0,
  fontSizePt: 11,
  dateStyle: 'BOXES',
  acPayee: true,
  printAccountNumber: false,
  signatoryText: null,
  layout: CTS_2010_LAYOUT,
  ...t,
});

describe('cheque printing', () => {
  it('writes whole numbers Indian style', () => {
    expect(indianNumberInWords(0)).toBe('Zero');
    expect(indianNumberInWords(7)).toBe('Seven');
    expect(indianNumberInWords(15)).toBe('Fifteen');
    expect(indianNumberInWords(40)).toBe('Forty');
    expect(indianNumberInWords(99)).toBe('Ninety Nine');
    expect(indianNumberInWords(100)).toBe('One Hundred');
    expect(indianNumberInWords(1005)).toBe('One Thousand Five');
    expect(indianNumberInWords(12500)).toBe('Twelve Thousand Five Hundred');
    expect(indianNumberInWords(100000)).toBe('One Lakh');
    expect(indianNumberInWords(123456)).toBe('One Lakh Twenty Three Thousand Four Hundred Fifty Six');
    expect(indianNumberInWords(10000000)).toBe('One Crore');
    expect(indianNumberInWords(123456789)).toBe('Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine');
    expect(indianNumberInWords(1500000000)).toBe('One Hundred Fifty Crore');
    expect(() => indianNumberInWords(1.5)).toThrow();
  });

  it('writes an amount as a cheque does, with paise', () => {
    expect(rupeesInWords('12500.50')).toBe('Rupees Twelve Thousand Five Hundred and Fifty Paise Only');
    expect(rupeesInWords(25000)).toBe('Rupees Twenty Five Thousand Only');
    expect(rupeesInWords('0.75')).toBe('Rupees Zero and Seventy Five Paise Only');
    expect(rupeesInWords('1.05')).toBe('Rupees One and Five Paise Only');
  });

  it('puts figures in Indian grouping, guarded against additions', () => {
    expect(chequeFigures('123456.78')).toBe('**1,23,456.78/-');
    expect(chequeFigures('12500.5')).toBe('**12,500.50/-');
    expect(chequeFigures('999')).toBe('**999.00/-');
    expect(chequeFigures('123456789')).toBe('**12,34,56,789.00/-');
  });

  it('places each field on the leaf: date boxes, payee, words, figures, A/C payee', () => {
    const html = renderChequeHtml(template({ signatoryText: 'For Acme & Co' }), { payee: 'Sharma <Traders>', amount: '12500.50', date: '2026-11-05' });
    expect(html).toContain('@page { size: 202mm 92mm; margin: 0; }');
    // DDMMYYYY, one digit per box 5.1 mm apart from 152 mm.
    expect(html).toContain('<div class="f" style="left:152mm;top:8mm">0</div>');
    expect(html).toContain('<div class="f" style="left:157.1mm;top:8mm">5</div>');
    expect(html).toContain('<div class="f" style="left:187.7mm;top:8mm">6</div>');
    expect(html).toContain('Sharma &lt;Traders&gt;');
    expect(html).toContain('Rupees Twelve Thousand Five Hundred and Fifty Paise Only');
    expect(html).toContain('**12,500.50/-');
    expect(html).toContain('A/C PAYEE');
    expect(html).toContain('For Acme &amp; Co');
    expect(html).not.toContain('A/c No.');
  });

  it('prints the date in one piece, the account number, no crossing, on A4 with offsets', () => {
    const html = renderChequeHtml(template({ paper: 'A4', dateStyle: 'TEXT', acPayee: false, printAccountNumber: true, offsetXMm: 4, offsetYMm: -2.5 }), {
      payee: 'Sharma Traders',
      amount: '100',
      date: '2026-11-05',
      accountNumber: '50200012345678',
    });
    expect(html).toContain('@page { size: 210mm 297mm; margin: 0; }');
    expect(html).toContain('left: 4mm; top: -2.5mm; width: 202mm; height: 92mm;');
    expect(html).toContain('>05/11/2026</div>');
    expect(html).toContain('A/c No. 50200012345678');
    expect(html).not.toContain('A/C PAYEE');
  });
});
