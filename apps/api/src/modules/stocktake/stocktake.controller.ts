import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import {
  ApproveStocktakeDto,
  CancelStocktakeDto,
  CreateStocktakeDto,
  RecountStocktakeDto,
  RejectStocktakeDto,
  SaveCountedLinesDto,
  StartStocktakeDto,
  StocktakeSettingsDto,
  SubmitStocktakeDto,
  TakeOverStocktakeDto,
  UpdateStocktakeItemDto,
} from './dto/stocktake.dto';
import { blindForCounter, blindItem, cannotSendReasons, COUNTABLE } from './stocktake-rules';
import { StocktakeService } from './stocktake.service';
import { SaveKey } from '../../common/decorators/save-key.decorator';
import { RequireStepUp } from '../../common/auth/step-up';

@ApiTags('stocktake')
@ApiBearerAuth()
@RequiresModule('warehouse')
@Controller('stocktakes')
export class StocktakeController {
  constructor(private readonly service: StocktakeService) {}

  @Post()
  @RequireAnyPermission('shop:write', 'stock_count:write')
  async create(@CurrentUser() user: RequestUser, @Body() dto: CreateStocktakeDto, @SaveKey() idempotencyKey?: string) {
    return blindForCounter(user.id, await this.service.create(user, dto, idempotencyKey));
  }

  @Get()
  @RequireAnyPermission('shop:read', 'stock:read')
  async list(@CurrentUser() user: RequestUser, @Query('shop_id') shopId?: string, @Query('summary') summary?: string) {
    if (summary === 'true') return this.service.summaries(user, shopId);
    return (await this.service.list(user, shopId)).map((session) => blindForCounter(user.id, session));
  }

  @Get('settings')
  @RequireAnyPermission('shop:read', 'stock:read')
  settings(@CurrentUser() user: RequestUser) { return this.service.settings(user); }

  @Put('settings')
  @RequirePermission('shop:write')
  saveSettings(@CurrentUser() user: RequestUser, @Body() dto: StocktakeSettingsDto) { return this.service.saveSettings(user, dto); }

  @Get('approvers')
  @RequireAnyPermission('shop:write', 'stock_count:write')
  approvers(@CurrentUser() user: RequestUser, @Query('shop_id') shopId?: string) { return this.service.approvers(user, shopId); }

  @Get('counters')
  @RequireAnyPermission('shop:write', 'stock_count:write')
  counters(@CurrentUser() user: RequestUser, @Query('shop_id') shopId?: string) { return this.service.counters(user, shopId); }

  @Get(':id')
  @RequireAnyPermission('shop:read', 'stock:read')
  async detail(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return blindForCounter(user.id, await this.service.detail(user, id));
  }

  @Post(':id/start')
  @RequireAnyPermission('shop:write', 'stock_count:write')
  async start(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartStocktakeDto) {
    return blindForCounter(user.id, await this.service.start(user, id, dto));
  }

  @Patch(':id/items/:itemId')
  @RequireAnyPermission('shop:write', 'stock_count:write')
  async updateItem(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Param('itemId', ParseUUIDPipe) itemId: string, @Body() dto: UpdateStocktakeItemDto) {
    const { item, status } = await this.service.updateItem(user, id, itemId, dto);
    return COUNTABLE.includes(status) ? blindItem(item) : item;
  }

  /** Many lines at once, also numbers that were counted a while ago without a signal. Each line has its own answer. */
  @Post(':id/lines')
  @RequireAnyPermission('shop:write', 'stock_count:write')
  async saveLines(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveCountedLinesDto) {
    const { status, lines } = await this.service.saveLines(user, id, dto.lines);
    return { status, lines: lines.map((line) => (line.item ? { ...line, item: blindItem(line.item) } : line)) };
  }

  @Post(':id/submit')
  @RequireAnyPermission('shop:write', 'stock_count:write')
  submit(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitStocktakeDto) { return this.service.submit(user, id, dto); }

  @Post(':id/approve')
  @RequirePermission('shop:write')
  @RequireStepUp()
  approve(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveStocktakeDto, @Headers('x-client-capabilities') capabilities?: string) {
    return this.service.approve(user, id, dto, { fromPhoneApp: cannotSendReasons(user.appDeviceId, capabilities) });
  }

  @Post(':id/reject')
  @RequirePermission('shop:write')
  reject(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectStocktakeDto) { return this.service.reject(user, id, dto); }

  @Post(':id/recount')
  @RequirePermission('shop:write')
  recount(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RecountStocktakeDto) { return this.service.recount(user, id, dto); }

  @Post(':id/cancel')
  @RequireAnyPermission('shop:write', 'stock_count:write')
  cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelStocktakeDto) { return this.service.cancel(user, id, dto); }

  @Post(':id/take-over')
  @RequirePermission('shop:write')
  async takeOver(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TakeOverStocktakeDto) {
    return blindForCounter(user.id, await this.service.takeOver(user, id, dto));
  }

  @Post(':id/post')
  @RequirePermission('shop:write')
  @RequireStepUp()
  post(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) { return this.service.post(user, id); }
}
