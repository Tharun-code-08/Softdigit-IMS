import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ListSerialNumbersDto, UpdateSerialNumberDto } from './dto/serial-number.dto';
import { SerialNumbersService } from './serial-numbers.service';

/** B3.7a: serial numbers of serialised products (serials module). */
@ApiTags('serial-numbers')
@ApiBearerAuth()
@RequiresModule('serials')
@Controller('serial-numbers')
export class SerialNumbersController {
  constructor(private readonly serials: SerialNumbersService) {}

  @RequirePermission('shop:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: ListSerialNumbersDto) {
    return this.serials.list(user, query);
  }

  /** A serial with its history. */
  @RequirePermission('shop:read')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.serials.get(user, id);
  }

  @RequirePermission('shop:write')
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateSerialNumberDto) {
    return this.serials.update(user, id, dto);
  }
}
