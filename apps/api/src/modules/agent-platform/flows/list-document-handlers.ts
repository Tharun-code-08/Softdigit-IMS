import { Inject, Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { ReadingDraftService } from '../reading/reading-draft.service';
import { TypedReadingService } from '../reading/typed-reading.service';
import { FlowFormRegistry } from './flow-form';
import { ListDocumentAnswerHandler } from './list-document-answer.handler';
import { ListDocumentFormService } from './list-document-form.service';
import { SupplierReturnV2FormService } from './supplier-return-v2/supplier-return-v2.form.service';

/** The three kinds, one provider each (the module registers a handler per form key). They differ only in the kind they are made for. */
@Injectable()
export class StockCountAnswerHandler extends ListDocumentAnswerHandler {
  constructor(prisma: PrismaService, typed: TypedReadingService, drafts: ReadingDraftService, form: ListDocumentFormService, forms: FlowFormRegistry) {
    super('stock_count', prisma, typed, drafts, form, forms);
  }
}

@Injectable()
export class CustomerReturnAnswerHandler extends ListDocumentAnswerHandler {
  constructor(prisma: PrismaService, typed: TypedReadingService, drafts: ReadingDraftService, form: ListDocumentFormService, forms: FlowFormRegistry) {
    super('customer_return', prisma, typed, drafts, form, forms);
  }
}

@Injectable()
export class SupplierReturnAnswerHandler extends ListDocumentAnswerHandler {
  // The live form, when it has been switched on for the person's company (it then opens in place of the single-screen one).
  constructor(prisma: PrismaService, typed: TypedReadingService, drafts: ReadingDraftService, form: ListDocumentFormService, forms: FlowFormRegistry, @Optional() @Inject(SupplierReturnV2FormService) live?: SupplierReturnV2FormService) {
    super('supplier_return', prisma, typed, drafts, form, forms, live);
  }
}
