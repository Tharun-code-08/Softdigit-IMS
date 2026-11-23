import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreatePartyAddressDto, CreatePartyContactDto, UpdatePartyAddressDto, UpdatePartyContactDto } from './dto/party-book.dto';
import { PartyBookService } from './party-book.service';

const uuid = new ParseUUIDPipe();

/** B2.3a: customers' address books and contacts, with the customers module's permissions. */
@ApiTags('customers')
@ApiBearerAuth()
@RequiresModule('customers')
@Controller('customers')
export class CustomerBookController {
  constructor(private readonly book: PartyBookService) {}

  @RequirePermission('shop:read')
  @Get(':id/addresses')
  addresses(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.book.addresses(user, 'customer', id);
  }

  @RequirePermission('shop:write')
  @Post(':id/addresses')
  createAddress(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CreatePartyAddressDto) {
    return this.book.createAddress(user, 'customer', id, dto);
  }

  @RequirePermission('shop:write')
  @Patch('addresses/:addressId')
  updateAddress(@CurrentUser() user: RequestUser, @Param('addressId', uuid) addressId: string, @Body() dto: UpdatePartyAddressDto) {
    return this.book.updateAddress(user, 'customer', addressId, dto);
  }

  @RequirePermission('shop:write')
  @Delete('addresses/:addressId')
  removeAddress(@CurrentUser() user: RequestUser, @Param('addressId', uuid) addressId: string) {
    return this.book.removeAddress(user, 'customer', addressId);
  }

  @RequirePermission('shop:read')
  @Get(':id/contacts')
  contacts(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.book.contacts(user, 'customer', id);
  }

  @RequirePermission('shop:write')
  @Post(':id/contacts')
  createContact(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CreatePartyContactDto) {
    return this.book.createContact(user, 'customer', id, dto);
  }

  @RequirePermission('shop:write')
  @Patch('contacts/:contactId')
  updateContact(@CurrentUser() user: RequestUser, @Param('contactId', uuid) contactId: string, @Body() dto: UpdatePartyContactDto) {
    return this.book.updateContact(user, 'customer', contactId, dto);
  }

  @RequirePermission('shop:write')
  @Delete('contacts/:contactId')
  removeContact(@CurrentUser() user: RequestUser, @Param('contactId', uuid) contactId: string) {
    return this.book.removeContact(user, 'customer', contactId);
  }
}

/** B2.3a: suppliers' address books and contacts, with the suppliers module's permissions. */
@ApiTags('suppliers')
@ApiBearerAuth()
@RequiresModule('suppliers')
@Controller('suppliers')
export class SupplierBookController {
  constructor(private readonly book: PartyBookService) {}

  @RequirePermission('supplier:read')
  @Get(':id/addresses')
  addresses(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.book.addresses(user, 'supplier', id);
  }

  @RequirePermission('supplier:write')
  @Post(':id/addresses')
  createAddress(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CreatePartyAddressDto) {
    return this.book.createAddress(user, 'supplier', id, dto);
  }

  @RequirePermission('supplier:write')
  @Patch('addresses/:addressId')
  updateAddress(@CurrentUser() user: RequestUser, @Param('addressId', uuid) addressId: string, @Body() dto: UpdatePartyAddressDto) {
    return this.book.updateAddress(user, 'supplier', addressId, dto);
  }

  @RequirePermission('supplier:write')
  @Delete('addresses/:addressId')
  removeAddress(@CurrentUser() user: RequestUser, @Param('addressId', uuid) addressId: string) {
    return this.book.removeAddress(user, 'supplier', addressId);
  }

  @RequirePermission('supplier:read')
  @Get(':id/contacts')
  contacts(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.book.contacts(user, 'supplier', id);
  }

  @RequirePermission('supplier:write')
  @Post(':id/contacts')
  createContact(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CreatePartyContactDto) {
    return this.book.createContact(user, 'supplier', id, dto);
  }

  @RequirePermission('supplier:write')
  @Patch('contacts/:contactId')
  updateContact(@CurrentUser() user: RequestUser, @Param('contactId', uuid) contactId: string, @Body() dto: UpdatePartyContactDto) {
    return this.book.updateContact(user, 'supplier', contactId, dto);
  }

  @RequirePermission('supplier:write')
  @Delete('contacts/:contactId')
  removeContact(@CurrentUser() user: RequestUser, @Param('contactId', uuid) contactId: string) {
    return this.book.removeContact(user, 'supplier', contactId);
  }
}
