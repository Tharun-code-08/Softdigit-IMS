import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ConfirmSupplierDeletionDto } from './dto/confirm-supplier-deletion.dto';
import { CreateSupplierDto } from './dto/create-supplier.dto';
import { ListSuppliersDto } from './dto/list-suppliers.dto';
import { UpdateSupplierDto } from './dto/update-supplier.dto';
import { SuppliersService } from './suppliers.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CustomFieldsWrite } from '../../common/config/custom-field-values';
import { CustomFieldsFilter } from '../../common/config/custom-field-values';

@ApiTags('suppliers')
@RequiresModule('suppliers')
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  // The admin email links to the web page /supplier-delete/confirm, never here. That page
  // previews, then deletes only on an explicit click, so link scanners and prefetchers
  // (which follow GET links) cannot delete a supplier. The token travels in the body.
  @Public()
  @SystemAccess('Supplier deletion confirmation link: finds the request by its token')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('confirm-deletion/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Show which supplier a deletion confirmation token would delete (no change)' })
  previewDeletion(@Body() dto: ConfirmSupplierDeletionDto) {
    return this.suppliers.previewDeletion(dto.token);
  }

  @Public()
  @SystemAccess('Supplier deletion confirmation link: finds the request by its token')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('confirm-deletion')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm supplier deletion with the token from the admin email' })
  confirmDeletion(@Body() dto: ConfirmSupplierDeletionDto) {
    return this.suppliers.confirmDeletion(dto.token);
  }

  @ApiBearerAuth()
  @RequirePermission('supplier:read')
  @CustomFieldsFilter()
  @Get()
  @ApiOperation({ summary: 'List suppliers (paginated)' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListSuppliersDto) {
    return this.suppliers.list(user, query);
  }

  @ApiBearerAuth()
  @RequirePermission('supplier:write')
  @CustomFieldsWrite('create')
  @Post()
  @ApiOperation({ summary: 'Create a supplier' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateSupplierDto, @Headers('x-idempotency-key') idempotencyKey?: string) {
    return this.suppliers.create(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @ApiBearerAuth()
  @RequirePermission('supplier:read')
  @Get(':id/deletion-impact')
  @ApiOperation({ summary: 'Impact summary before deleting a supplier' })
  deletionImpact(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.suppliers.getDeletionImpact(user, id);
  }

  @ApiBearerAuth()
  @RequirePermission('supplier:read')
  @Get(':id')
  @ApiOperation({ summary: 'Get a supplier by id' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.suppliers.get(user, id);
  }

  @ApiBearerAuth()
  @RequirePermission('supplier:write')
  @CustomFieldsWrite('update')
  @Patch(':id')
  @ApiOperation({ summary: 'Update a supplier' })
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSupplierDto,
  ) {
    return this.suppliers.update(user, id, dto);
  }

  @ApiBearerAuth()
  @RequirePermission('supplier:write')
  @Post(':id/request-deletion')
  @ApiOperation({ summary: 'Email admin to confirm supplier deletion' })
  requestDeletion(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.suppliers.requestDeletion(user, id);
  }

  @ApiBearerAuth()
  @RequirePermission('supplier:write')
  @Delete(':id')
  @ApiOperation({ summary: 'Request supplier deletion (sends admin confirmation email)' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.suppliers.requestDeletion(user, id);
  }
}
