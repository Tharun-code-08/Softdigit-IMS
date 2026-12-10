import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { buildCatalogue, type Catalogue, type CatalogueVersion } from '../../common/plans/plan-catalogue';
import { BillingQuoteService } from './billing-quote.service';

/**
 * The plans, their prices and limits, for anyone: the pricing pages, the sign-up plan step, the phone app. Both catalogues
 * are returned, and `defaultVersion` says which one a visitor who is not signed in should see (the new-pricing switch's
 * default). A signed-in workspace picks by the `pricing.version` its own subscription reports.
 */
@ApiTags('public')
@Controller('public/plans')
export class PublicPlansController {
  constructor(private readonly quotes: BillingQuoteService) {}

  @Public()
  @SystemAccess('Reads the new-pricing switch default, a platform setting; returns only public plan facts')
  @Get()
  @ApiOperation({ summary: 'Plan names, prices, limits and support promises, in both pricing versions' })
  async plans(): Promise<{ defaultVersion: CatalogueVersion; catalogues: Record<CatalogueVersion, Catalogue> }> {
    const gstPercent = this.quotes.gstPercent();
    const defaultVersion: CatalogueVersion = (await this.quotes.newRulesFor(null)) ? '2027' : 'legacy';
    return {
      defaultVersion,
      catalogues: { legacy: buildCatalogue('legacy', { gstPercent }), '2027': buildCatalogue('2027', { gstPercent }) },
    };
  }
}
