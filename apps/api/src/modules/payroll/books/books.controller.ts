import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { BookAccountsService } from './book-accounts.service';
import { type BookAccountsDto, type MoneyAccountsDto, SetBookAccountDto } from './books.dto';

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@OneNameInUsage()
@Controller('payroll')
export class PayrollBooksController {
  constructor(private readonly accounts: BookAccountsService) {}

  @RequirePermission('payroll:read')
  @UseGuards(PayrollSwitchGuard)
  @Get('setup/accounts')
  @ApiOperation({ summary: 'The account in the books of each kind of line and each pay part, with what can be chosen' })
  @ApiResponse({ status: 200, description: 'inUse, startsOn, version, rows and choices. Without books in use rows and choices are empty.' })
  get(@CurrentUser() user: RequestUser): Promise<BookAccountsDto> {
    return this.accounts.get(user);
  }

  @RequirePermission('payroll:manage')
  @UseGuards(PayrollSwitchGuard)
  @Put('setup/accounts/:row')
  @ApiOperation({ summary: 'Choose the account of a row, or its start account again. It counts from the next entry on' })
  @ApiBody({ type: SetBookAccountDto })
  @ApiResponse({ status: 200, description: 'As the list.' })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 403, description: 'OWNER_ONLY: after the start only the Owner changes the accounts for what is owed.' })
  @ApiResponse({ status: 404, description: 'No such kind of line or pay part.' })
  @ApiResponse({ status: 409, description: 'BOOKS_NOT_ACTIVE. ACCOUNT_IN_USE: entries stand on it. CHANGED_MEANWHILE: details.by and details.at say who changed something here and when.' })
  set(@CurrentUser() user: RequestUser, @Param('row') row: string, @Body(new NamedFields(SetBookAccountDto)) dto: Checked<SetBookAccountDto>): Promise<BookAccountsDto> {
    return this.accounts.set(user, row, dto);
  }

  /** Not behind the switch: an approved run is paid while the new payroll is switched off too. */
  @RequirePermission('payroll:read')
  @Get('money-accounts')
  @ApiOperation({ summary: 'The bank and cash accounts of the books, with the one that is proposed for each way of paying' })
  @ApiResponse({ status: 200, description: 'inUse, startsOn, accounts and suggested.' })
  money(@CurrentUser() user: RequestUser): Promise<MoneyAccountsDto> {
    return this.accounts.moneyAccounts(user);
  }
}
