import { IsBoolean, IsEmail, IsOptional, IsString, Length } from 'class-validator';

export class ClaimWorkspaceMailDto {
  /** The part before @. Checked against the name rules by the service. */
  @IsString()
  @Length(1, 64)
  name!: string;

  /** Shown as the sender's name; the company name when not given. */
  @IsOptional()
  @IsString()
  @Length(1, 120)
  displayName?: string;

  /** Where replies go; the signed-in owner's email when not given. */
  @IsOptional()
  @IsEmail()
  forwardToEmail?: string;
}

export class UpdateWorkspaceMailDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  displayName?: string;

  @IsOptional()
  @IsEmail()
  forwardToEmail?: string;

  /** On: workspace mail goes from this address. Off: from the workspace's own mail server. */
  @IsOptional()
  @IsBoolean()
  useForSending?: boolean;
}
