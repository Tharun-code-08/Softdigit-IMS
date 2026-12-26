import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsUUID, Min, ValidateIf } from 'class-validator';
import type { AccountRow, BooksAccount, MoneyAccounts, RowGroup } from '../../../common/ledger-port/payroll-port';

const VERSION = { message: 'Reload the page and try again.' };

export class SetBookAccountDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'One of the choices of the group of the row. Null: the start account again' })
  @ValidateIf((_, value: unknown) => value !== null)
  @IsUUID(undefined, { message: 'Choose an account from the list.' })
  accountId!: string | null;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'The version that the page was opened with' })
  @IsInt(VERSION)
  @Min(0, VERSION)
  version!: number;
}

/** Without books in use there are no rows and no choices. */
export type BookAccountsDto = { inUse: boolean; startsOn: string | null; version: number; rows: (AccountRow & { mayChange: boolean })[]; choices: Record<RowGroup, BooksAccount[]> };
export type MoneyAccountsDto = { inUse: boolean; startsOn: string | null } & MoneyAccounts;
