import { RequireStepUp } from '../../../common/auth/step-up';
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { CancelJournalEntryDto, ListJournalEntriesDto, SaveJournalEntryDto, SubmitJournalEntryDto } from './dto/journal-entry.dto';
import { JournalEntryService } from './journal-entry.service';
import { TrialDocumentCap } from '../../billing/decorators/trial-document-cap.decorator';

/** Reading needs accounting:read; making, submitting and cancelling entries needs accounting:post. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/journal-entries')
export class JournalEntriesController {
  constructor(private readonly journals: JournalEntryService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Journal entries, newest first' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListJournalEntriesDto) {
    return this.journals.list(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:post')
  @Get('approvers')
  @ApiOperation({ summary: 'Who can approve journal entries (accounting:approve), other than you' })
  approvers(@CurrentUser() user: RequestUser) {
    return this.journals.approvers(requireCompanyId(user), user.id);
  }

  @RequirePermission('accounting:read')
  @Get(':id')
  @ApiOperation({ summary: 'A journal entry with its lines' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.journals.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @TrialDocumentCap('journal_entries')
  @Post()
  @ApiOperation({ summary: 'Save a draft journal entry (numbered JV-<fiscal year>-NNNNN)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveJournalEntryDto) {
    return this.journals.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:post')
  @Put(':id')
  @ApiOperation({ summary: 'Replace a draft journal entry' })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SaveJournalEntryDto) {
    return this.journals.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:post')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a draft journal entry' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.journals.remove(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post(':id/submit')
  @ApiOperation({ summary: 'Post a draft to the ledger, or send it for approval at or above the threshold' })
  submit(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SubmitJournalEntryDto) {
    return this.journals.submit(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:post')
  @RequireStepUp()
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a posted entry by posting its reversal dated today' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CancelJournalEntryDto) {
    return this.journals.cancel(user, requireCompanyId(user), id, dto);
  }
}
