import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { RunStatementQueryDto, SaveStatementTemplateDto } from './dto/statement-template.dto';
import { StatementTemplatesService } from './statement-templates.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

/** Custom financial statements (accounting roadmap 8.1c): designing and running them needs accounting:report. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Plus only. These are reports, so reading them is the feature.
@RequiresPlanFeature('accounting_advanced', { reads: true })
@Controller('accounting/statement-templates')
export class StatementTemplatesController {
  constructor(private readonly templates: StatementTemplatesService) {}

  @RequirePermission('accounting:report')
  @Get()
  @ApiOperation({ summary: 'The custom statements the company has laid out' })
  list(@CurrentUser() user: RequestUser) {
    return this.templates.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:report')
  @Post('sample')
  @ApiOperation({ summary: 'Adds a ready-made management profit and loss to start from' })
  sample(@CurrentUser() user: RequestUser) {
    return this.templates.createSample(user, requireCompanyId(user));
  }

  @RequirePermission('accounting:report')
  @Get(':id')
  @ApiOperation({ summary: 'One custom statement with its rows' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:report')
  @Get(':id/run')
  @ApiOperation({ summary: 'Runs a custom statement over a range, one column per period' })
  run(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Query() query: RunStatementQueryDto) {
    return this.templates.run(requireCompanyId(user), id, query);
  }

  @RequirePermission('accounting:report')
  @Get(':id/run/csv')
  @ApiOperation({ summary: 'A custom statement as CSV' })
  async runCsv(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Query() query: RunStatementQueryDto, @Res() res: Response) {
    const file = await this.templates.runCsv(requireCompanyId(user), id, query);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequirePermission('accounting:report')
  @Post()
  @ApiOperation({ summary: 'Lays out a new custom statement' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveStatementTemplateDto) {
    return this.templates.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:report')
  @Patch(':id')
  @ApiOperation({ summary: 'Changes a custom statement (the whole of it is sent)' })
  update(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveStatementTemplateDto) {
    return this.templates.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:report')
  @Delete(':id')
  @ApiOperation({ summary: 'Deletes a custom statement' })
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.remove(user, requireCompanyId(user), id);
  }
}
