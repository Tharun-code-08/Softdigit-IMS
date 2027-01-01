import { BadRequestException } from '@nestjs/common';
import { DocumentPdfService } from './document-pdf.service';

describe('the till receipt of a bill', () => {
  const ask = (status: string) => {
    const render = jest.fn().mockResolvedValue({ filename: 'Bill.pdf' });
    const service = { prisma: { invoiceHeader: { findUnique: jest.fn().mockResolvedValue({ status }) } }, renderPosBillPdfByIdWithRetry: render };
    return { render, made: DocumentPdfService.prototype.renderTillReceipt.call(service as never, 'inv-1') };
  };

  it.each(['DRAFT', 'VOID'])('is refused for a %s bill', async (status) => {
    const { made, render } = ask(status);
    await expect(made).rejects.toThrow(BadRequestException);
    expect(render).not.toHaveBeenCalled();
  });

  it('says what is still owed on an issued one', async () => {
    const { made, render } = ask('ISSUED');
    await made;
    expect(render).toHaveBeenCalledWith('inv-1', 3, 500, { showDue: true });
  });
});
