import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateDeliveryNoteDto, ListDeliveryNotesDto, PickListDto, UpdateDeliveryNoteDto } from './dto/delivery-note.dto';
import { DeliveryNotesService } from './delivery-notes.service';

const uuid = new ParseUUIDPipe();

/** B3.5b: delivery notes (dispatch module), with the sales order permissions (shop:read / shop:write). */
@ApiTags('delivery-notes')
@ApiBearerAuth()
@RequiresModule('dispatch')
@Controller('delivery-notes')
export class DeliveryNotesController {
  constructor(private readonly service: DeliveryNotesService) {}

  @RequirePermission('shop:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: ListDeliveryNotesDto) {
    return this.service.list(user, query);
  }

  /** B3.5d: a pick list for one or more notes of a shop (`?ids=a,b`), grouped by storage location. */
  @RequirePermission('shop:read')
  @Get('pick-list')
  pickList(@CurrentUser() user: RequestUser, @Query() query: PickListDto) {
    return this.service.pickList(user, query.ids);
  }

  @RequirePermission('shop:read')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.service.get(user, id);
  }

  @RequirePermission('shop:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateDeliveryNoteDto, @Headers('x-idempotency-key') idempotencyKey?: string) {
    return this.service.create(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @RequirePermission('shop:write')
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateDeliveryNoteDto) {
    return this.service.update(user, id, dto);
  }

  @RequirePermission('shop:write')
  @Post(':id/post')
  post(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.service.post(user, id);
  }

  @RequirePermission('shop:write')
  @Post(':id/cancel')
  cancel(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.service.cancel(user, id);
  }
}
