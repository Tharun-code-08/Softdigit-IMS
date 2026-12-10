import { BullModule } from '@nestjs/bullmq';
import { Module, OnModuleInit } from '@nestjs/common';
import { CacheModule } from '../../common/cache/cache.module';
import { TenantConfigModule } from '../../common/config/config.module';
import { EventBus } from '../../common/event-platform/event-bus';
import { PrismaModule } from '../../prisma/prisma.module';
import { AccountingPostingModule } from '../accounting/posting/accounting-posting.module';
import { AuditModule } from '../audit/audit.module';
import { CustomersModule } from '../customers/customers.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { ProductsModule } from '../products/products.module';
import { SuppliersModule } from '../suppliers/suppliers.module';
import { ComplianceController } from './compliance.controller';
import { ComplianceService } from './compliance.service';
import { EINVOICE_QUEUE, EinvoiceProcessor, EinvoiceRequestedConsumer } from './gsp/einvoice.jobs';
import { EinvoiceService } from './gsp/einvoice.service';
import { GspModule } from './gsp/gsp.module';
import { EinvoicesController, GstPortalController } from './gsp/gst-portal.controller';
import { PARTY_GSTIN_QUEUE, PartyGstinProcessor, PartyGstinScheduler } from './gsp/party-gstins.jobs';
import { PartyGstinsService } from './gsp/party-gstins.service';
import { PartyTaxIdentityService } from './gsp/party-tax-identity.service';
import { GstLutsController } from './gst/gst-luts.controller';
import { GstLutsService } from './gst/gst-luts.service';
import { GstRegistersController } from './gst/gst-registers.controller';
import { GstRegistersService } from './gst/gst-registers.service';
import { Gstr2bController } from './gst/gstr2b.controller';
import { Gstr2bService } from './gst/gstr2b.service';
import { Gstr3bFilingsController } from './gst/gstr3b-filings.controller';
import { Gstr3bFilingsService } from './gst/gstr3b-filings.service';
import { Gstr3bReclaimsService } from './gst/gstr3b-reclaims.service';
import { TaxMastersService } from './gst/tax-masters.service';
import { TaxResolverService } from './gst/tax-resolver.service';
import { TaxController } from './gst/tax.controller';
import { BillsOfEntryController } from './imports/bills-of-entry.controller';
import { BillsOfEntryService } from './imports/bills-of-entry.service';
import { TdsChallansController } from './tds/tds-challans.controller';
import { TdsChallansService } from './tds/tds-challans.service';
import { TdsController } from './tds/tds.controller';
import { TdsService } from './tds/tds.service';

/**
 * Compliance: GST (set-up, letters of undertaking, registers, GSTR-1, GSTR-3B, GSTR-2B, bills of entry, the GST
 * portal and e-invoicing), TDS (sections, certificates, the computation, challans and Form 26Q) and the tax identity
 * summary. The module switch is `compliance`; TDS routes also need `accounting`.
 *
 * It never imports AccountingModule. From accounting it takes only the leaf AccountingPostingModule (vouchers for
 * bills of entry and TDS challans, e-invoice requests) and plain helper functions. AccountingModule imports this
 * module, so the books set-up can seed tax accounts and TDS sections.
 */
@Module({
  imports: [
    PrismaModule,
    TenantConfigModule,
    CacheModule,
    AuditModule,
    InvoicesModule,
    ProductsModule,
    CustomersModule,
    SuppliersModule,
    AccountingPostingModule,
    GspModule,
    BullModule.registerQueue({ name: EINVOICE_QUEUE }),
    BullModule.registerQueue({ name: PARTY_GSTIN_QUEUE }),
  ],
  controllers: [
    ComplianceController,
    TaxController,
    GstLutsController,
    GstRegistersController,
    Gstr2bController,
    Gstr3bFilingsController,
    BillsOfEntryController,
    GstPortalController,
    EinvoicesController,
    TdsController,
    TdsChallansController,
  ],
  providers: [
    ComplianceService,
    TaxMastersService,
    TaxResolverService,
    GstLutsService,
    GstRegistersService,
    Gstr2bService,
    Gstr3bReclaimsService,
    Gstr3bFilingsService,
    BillsOfEntryService,
    EinvoiceService,
    EinvoiceRequestedConsumer,
    EinvoiceProcessor,
    PartyGstinsService,
    PartyTaxIdentityService,
    PartyGstinScheduler,
    PartyGstinProcessor,
    TdsService,
    TdsChallansService,
  ],
  exports: [TaxMastersService, TaxResolverService, GstRegistersService],
})
export class ComplianceModule implements OnModuleInit {
  constructor(
    private readonly bus: EventBus,
    private readonly einvoiceRequested: EinvoiceRequestedConsumer,
  ) {}

  /** Each requested e-invoice becomes a job for the e-invoice worker. */
  onModuleInit(): void {
    this.bus.register(this.einvoiceRequested);
  }
}
