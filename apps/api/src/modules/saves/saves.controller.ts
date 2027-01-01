import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { SavesService, type SaveAnswer } from './saves.service';

@ApiTags('saves')
@ApiBearerAuth()
@Controller('saves')
export class SavesController {
  constructor(private readonly saves: SavesService) {}

  @AuthenticatedOnly('Answers only about saves the caller made')
  @Get(':key')
  @ApiOperation({ summary: 'After a lost answer: did the save with this Idempotency-Key happen, and what did it make' })
  find(@CurrentUser() user: RequestUser, @Param('key') key: string): Promise<SaveAnswer> {
    return this.saves.find(user, key);
  }
}
