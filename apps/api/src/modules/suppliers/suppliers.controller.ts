import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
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

  @Public()
  @SystemAccess('Supplier deletion confirmation link: finds the request by its token')
  @Get('confirm-deletion')
  @ApiOperation({ summary: 'Confirm supplier deletion from admin email link' })
  confirmDeletion(@Query('token') token: string) {
    return this.suppliers.confirmDeletion(token ?? '');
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
  @Get(':id/one-time-parties')
  @ApiOperation({ summary: "The One Time Supplier record's sellers, with their purchase orders" })
  oneTimeParties(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.suppliers.oneTimeParties(user, id);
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
