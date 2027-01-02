import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { RequireStepUp } from '../../../common/auth/step-up';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../../common/decorators/require-any-permission.decorator';
import { SaveKey } from '../../../common/decorators/save-key.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { CashExpensesService } from './cash-expenses.service';
import { CreateCashExpenseDto, ListCashExpensesDto } from './dto/cash-expense.dto';
import { JournalEntryService } from './journal-entry.service';

/** Small expenses paid in cash, for whoever may write a supplier bill. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@RequireAnyPermission('shop:write', 'billing:write')
@Controller('accounting/cash-expenses')
export class CashExpensesController {
  constructor(
    private readonly expenses: CashExpensesService,
    private readonly journals: JournalEntryService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Cash expenses of the shops the person may use, newest first (paginated)' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListCashExpensesDto) {
    return this.expenses.list(user, requireCompanyId(user), query);
  }

  /** The same people as for a journal entry, whose own list asks for a right to write in the books. */
  @Get('approvers')
  @ApiOperation({ summary: 'Who can approve an expense that reaches the approval limit, other than you' })
  approvers(@CurrentUser() user: RequestUser) {
    return this.journals.approvers(requireCompanyId(user), user.id);
  }

  @RequireStepUp()
  @Post()
  @ApiOperation({ summary: 'Save a cash expense and post it, or send it to its approver (idempotent with a key)' })
  @ApiResponse({ status: 400, description: 'APPROVER_REQUIRED: the amount reaches the approval limit and nobody is named to approve it. DIMENSION_REQUIRED: the books ask for a dimension on every expense.' })
  @ApiResponse({ status: 409, description: 'DAY_COUNTED: it is paid from the drawer on a day whose cash is already counted.' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateCashExpenseDto, @SaveKey() idempotencyKey?: string) {
    return this.expenses.create(user, requireCompanyId(user), dto, idempotencyKey);
  }
}
