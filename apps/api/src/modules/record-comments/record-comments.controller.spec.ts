import { PATH_METADATA } from '@nestjs/common/constants';
import { REQUIRES_MODULE_KEY } from '../../common/config/requires-module.decorator';
import { PERMISSIONS_ANY_KEY } from '../../common/decorators/require-any-permission.decorator';
import { PERMISSIONS_KEY } from '../../common/decorators/require-permission.decorator';
import { RECORD_KINDS, type RecordKind } from '../../common/record-comments/record-kinds';
import * as controllers from './record-comments.controller';
import { person } from './testing';

const ALL = [
  controllers.MaterialRequestCommentsController,
  controllers.PurchaseOrderCommentsController,
  controllers.GoodsReceiptCommentsController,
  controllers.ProductCommentsController,
  controllers.GoodsIssueCommentsController,
  controllers.SupplierReturnCommentsController,
  controllers.StockTransferCommentsController,
  controllers.StocktakeCommentsController,
  controllers.SalesQuotationCommentsController,
  controllers.SalesOrderCommentsController,
  controllers.DeliveryNoteCommentsController,
  controllers.LeadCommentsController,
  controllers.DealCommentsController,
  controllers.TicketCommentsController,
  controllers.SupplierBillCommentsController,
  controllers.DamagedStockCommentsController,
];

describe('record comment routes', () => {
  it('guards each record’s comments with that record’s permission and module', () => {
    const controllerNames = [
      'MaterialRequest',
      'PurchaseOrder',
      'GoodsReceipt',
      'Product',
      'GoodsIssue',
      'SupplierReturn',
      'StockTransfer',
      'Stocktake',
      'SalesQuotation',
      'SalesOrder',
      'DeliveryNote',
      'Lead',
      'Deal',
      'Ticket',
      'SupplierBill',
      'DamagedStock',
    ];
    const declared = ALL.map((cls) => ({
      name: cls.name,
      path: Reflect.getMetadata(PATH_METADATA, cls),
      permission: Reflect.getMetadata(PERMISSIONS_KEY, cls),
      anyOf: Reflect.getMetadata(PERMISSIONS_ANY_KEY, cls),
      module: Reflect.getMetadata(REQUIRES_MODULE_KEY, cls),
    }));
    expect(declared).toEqual(
      (Object.keys(RECORD_KINDS) as RecordKind[]).map((kind, index) => {
        const record: { permission: string; orPermission?: string; module?: string } = RECORD_KINDS[kind];
        return {
        name: controllerNames[index] + 'CommentsController',
        path: `${kind}/:recordId/comments`,
        permission: record.orPermission ? undefined : [record.permission],
        anyOf: record.orPermission ? [record.permission, record.orPermission] : undefined,
        module: record.module,
        };
      }),
    );
  });

  it('downloads under the file’s own name, never to be run by the browser', async () => {
    const service = { open: jest.fn().mockResolvedValue({ name: "ரசீது (1)'.pdf", contentType: 'application/pdf', content: Buffer.from('x') }) };
    const response = { set: jest.fn(), send: jest.fn() };
    const controller = new controllers.ProductCommentsController(service as never);

    await controller.open(person(), 'r1', 'c1', 'f1', response as never);

    expect(service.open).toHaveBeenCalledWith(person(), 'PRODUCT', 'r1', 'c1', 'f1');
    expect(response.set).toHaveBeenCalledWith({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('ரசீது')}%20%281%29%27.pdf`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    expect(response.send).toHaveBeenCalledWith(Buffer.from('x'));
  });
});
