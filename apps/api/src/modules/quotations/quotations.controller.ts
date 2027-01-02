import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { AcceptAutoLinkQuotationDto } from './dto/accept-auto-link-quotation.dto';
import { CreateQuotationDto } from './dto/create-quotation.dto';
import { UpdateQuotationDto } from './dto/update-quotation.dto';
import { QuotationsService } from './quotations.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';

@ApiTags('quotations')
@ApiBearerAuth()
@RequiresModule('rfqs')
@Controller('quotations')
export class QuotationsController {
  constructor(private readonly quotations: QuotationsService) {}

  /** Who may see the requests for prices (rfq:read) also sees what the suppliers answered. */
  @RequireAnyPermission('quote:read', 'rfq:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query('rfq_id') rfqId?: string) {
    return this.quotations.list(user, rfqId);
  }

  @RequirePermission('quote:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateQuotationDto) {
    return this.quotations.create(user, dto);
  }

  @RequireAnyPermission('quote:read', 'rfq:read')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.quotations.get(user, id);
  }

  @RequirePermission('quote:write')
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdateQuotationDto) {
    return this.quotations.update(user, id, dto);
  }

  @RequirePermission('quote:write')
  @Post(':id/submit')
  submit(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.quotations.submit(user, id);
  }

  @RequirePermission('quote:write')
  @Post(':id/accept-auto-link')
  acceptAndAutoLink(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: AcceptAutoLinkQuotationDto,
  ) {
    return this.quotations.acceptAndAutoLink(user, id, dto);
  }
}

