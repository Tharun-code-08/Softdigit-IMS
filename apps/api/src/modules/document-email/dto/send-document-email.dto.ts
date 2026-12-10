import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { MAX_COMPOSE_MESSAGE, MAX_COMPOSE_RECIPIENTS } from '../document-email.compose';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/**
 * The body of a document send. Every field is optional: no body is the one-click send of the
 * standard email to the address on the record.
 */
export class SendDocumentEmailDto {
  @IsOptional()
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  to?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_COMPOSE_RECIPIENTS)
  @IsEmail({}, { each: true })
  cc?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_COMPOSE_RECIPIENTS)
  @IsEmail({}, { each: true })
  bcc?: string[];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  @Matches(/^[^\r\n]*$/, { message: 'The subject must be on one line.' })
  subject?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_COMPOSE_MESSAGE)
  message?: string;
}
