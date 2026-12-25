import { applyDecorators, ParseUUIDPipe, type ArgumentMetadata } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsUUID, Min, ValidateIf } from 'class-validator';
import { tidy } from '../../common/spreadsheets/first-sheet';

/** What the bodies and addresses of leave have in common. */
export const LOAD_AGAIN = { message: 'Load the page again.' };
export const DAY = { message: 'Use a day like 2027-01-15.' };
/** A year far away would be a date that no column holds. */
export const THIS_AGE = /^2\d{3}-/;
export const FROM_THE_LIST = { message: 'Choose from the list.' };

/** May be left out, but not sent as null. */
export const sent = (_: unknown, value: unknown) => value !== undefined;

/** The name of a leave type as the header of an Excel file is read, where it stands: without what nobody sees. */
export const AsHeader = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? tidy(value).replace(/\s+/g, ' ') : value));

/** An id as the database writes it, because what it names is looked up by it. */
const asStored = (id: unknown) => (typeof id === 'string' ? id.toLowerCase() : id);
export const IsId = (message: { message: string }) => applyDecorators(Transform(({ value }: { value: unknown }) => asStored(value)), IsUUID(undefined, message));

export class IdPipe extends ParseUUIDPipe {
  transform(value: string, metadata: ArgumentMetadata) {
    return super.transform(value.toLowerCase(), metadata);
  }
}

const VERSION = { type: 'integer', minimum: 1, description: 'The version the page was opened with. Without it nobody checks whether somebody else changed the type since' } as const;
/** `inAddress`: there every value is text. */
export const OpenedVersion = ({ inAddress = false } = {}) =>
  applyDecorators(ApiPropertyOptional(VERSION), ValidateIf(sent), ...(inAddress ? [Type(() => Number)] : []), IsInt(LOAD_AGAIN), Min(1, LOAD_AGAIN));
