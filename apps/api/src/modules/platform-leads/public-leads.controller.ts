import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { SubmitLeadDto } from './dto/sales-lead.dto';
import { SalesLeadsService } from './sales-leads.service';

/** The "Talk to us" form on the website and the pricing page. No sign-in: Turnstile, a rate limit and a trap field guard it. */
@ApiTags('public')
@Controller('public/leads')
export class PublicLeadsController {
  constructor(private readonly leads: SalesLeadsService) {}

  @Public()
  @SystemAccess('Saves a sales request from a visitor who is not signed in; a platform table, no tenant data')
  @Post()
  @HttpCode(200)
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Talk to us: a visitor asks for a demo or Enterprise pricing' })
  submit(@Body() dto: SubmitLeadDto) {
    return this.leads.submit(dto);
  }
}
