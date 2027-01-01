import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { WHATSAPP_DOCUMENT_KIND_KEYS, WHATSAPP_ONBOARDING_MODES } from '../whatsapp-business.constants';

/** What Meta's Embedded Signup popup gave the browser. */
export class ConnectWhatsAppBusinessDto {
  /** The one-time code from FB.login, exchanged for the business's token on the server. */
  @IsString()
  @Length(10, 2048)
  code!: string;

  @IsString()
  @Matches(/^\d{5,30}$/, { message: 'wabaId must be a WhatsApp Business account id' })
  wabaId!: string;

  @IsString()
  @Matches(/^\d{5,30}$/, { message: 'phoneNumberId must be a WhatsApp phone number id' })
  phoneNumberId!: string;

  @IsIn(WHATSAPP_ONBOARDING_MODES)
  mode!: (typeof WHATSAPP_ONBOARDING_MODES)[number];
}

export class UpdateWhatsAppDocumentsDto {
  @IsArray()
  @ArrayMaxSize(WHATSAPP_DOCUMENT_KIND_KEYS.length)
  @IsIn(WHATSAPP_DOCUMENT_KIND_KEYS, { each: true })
  documentKinds!: string[];
}

/** Whether the customer gets WhatsApp messages from the shop. */
export class UpdateWhatsAppConsentDto {
  @IsBoolean()
  allowed!: boolean;
}

export class SendDocumentWhatsAppDto {
  /** The mobile number a walk-in buyer gave, for their invoice or till bill. Not used for a named customer. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  mobile?: string;
}
