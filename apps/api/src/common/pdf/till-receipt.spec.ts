import { BadRequestException } from '@nestjs/common';
import { DocumentPdfService } from './document-pdf.service';

describe('the till receipt of a bill', () => {
  const ask = (status: string, currency = 'INR', fxRateUsed: number | null = null) => {
    const render = jest.fn().mockResolvedValue({ filename: 'Bill.pdf' });
    const prisma = {
      invoiceHeader: { findUnique: jest.fn().mockResolvedValue({ status, shopId: 's1', currency, fxRateUsed }) },
      // No company settings: the base currency is the default, INR.
      shop: { findUnique: jest.fn().mockResolvedValue({ companyId: null }) },
    };
    const service = { prisma, renderPosBillPdfByIdWithRetry: render };
    return { render, made: DocumentPdfService.prototype.renderTillReceipt.call(service as never, 'inv-1') };
  };

  it.each(['DRAFT', 'VOID'])('is refused for a %s bill', async (status) => {
    const { made, render } = ask(status);
    await expect(made).rejects.toThrow(BadRequestException);
    expect(render).not.toHaveBeenCalled();
  });

  it('is refused for a bill in another currency, which the roll would print as rupees', async () => {
    const { made, render } = ask('ISSUED', 'USD', 83);
    await expect(made).rejects.toThrow('This bill is in USD');
    expect(render).not.toHaveBeenCalled();
  });

  it('says what is still owed on an issued one', async () => {
    const { made, render } = ask('ISSUED');
    await made;
    expect(render).toHaveBeenCalledWith('inv-1', 3, 500, { showDue: true });
  });
});
