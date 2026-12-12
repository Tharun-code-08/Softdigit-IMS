import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { SaveRecurringJournalDto } from './dto/recurring-journal.dto';
import { RecurringJournalsService } from './recurring-journals.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

/** Recurring journals (accounting roadmap 6.6): reading needs accounting:read; making and running them, accounting:post. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting/recurring-journals')
export class RecurringJournalsController {
  constructor(private readonly recurring: RecurringJournalsService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Recurring journals, with their next dates and the last thing each made' })
  list(@CurrentUser() user: RequestUser) {
    return this.recurring.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:post')
  @Post('run')
  @ApiOperation({ summary: 'Makes every date due up to today, as the nightly job does' })
  async run(@CurrentUser() user: RequestUser) {
    const companyId = requireCompanyId(user);
    return this.recurring.runDue(companyId, await this.recurring.today(companyId), user);
  }

  @RequirePermission('accounting:post')
  @Post('runs/:runId/retry')
  @ApiOperation({ summary: 'Tries a failed date again' })
  retry(@CurrentUser() user: RequestUser, @Param('runId', ParseUUIDPipe) runId: string) {
    return this.recurring.retry(user, requireCompanyId(user), runId);
  }

  @RequirePermission('accounting:read')
  @Get(':id')
  @ApiOperation({ summary: 'One recurring journal with its lines and what its runs made' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.recurring.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post()
  @ApiOperation({ summary: 'Sets up a recurring journal (its lines are checked as a journal would be)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveRecurringJournalDto) {
    return this.recurring.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:post')
  @Patch(':id')
  @ApiOperation({ summary: 'Changes a recurring journal (the whole of it is sent)' })
  update(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveRecurringJournalDto) {
    return this.recurring.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:post')
  @Post(':id/pause')
  @ApiOperation({ summary: 'Pauses it: nothing is made until it is resumed' })
  pause(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.recurring.pause(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post(':id/resume')
  @ApiOperation({ summary: 'Resumes it from the next date to come' })
  resume(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.recurring.resume(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post(':id/end')
  @ApiOperation({ summary: 'Ends it for good' })
  end(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.recurring.end(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Delete(':id')
  @ApiOperation({ summary: 'Deletes one that has not made a journal yet' })
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.recurring.remove(user, requireCompanyId(user), id);
  }
}
