import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { MAX_FILES } from '../../common/record-comments/file-rules';

export class CommentFileDto {
  /** Made by the page, so the file can be matched to what it holds. */
  @IsUUID()
  key!: string;

  @IsString()
  @MaxLength(500)
  name!: string;

  @IsInt()
  @Min(0)
  size!: number;
}

export class AddCommentDto {
  /** Made by the page, so a double send is kept once. */
  @IsUUID()
  key!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  body?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILES)
  @ValidateNested({ each: true })
  @Type(() => CommentFileDto)
  files?: CommentFileDto[];

  /** People named in the text, who get a notice. On leads and deals. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID(undefined, { each: true })
  mentions?: string[];
}

export type FileDto = {
  id: string;
  key: string;
  name: string;
  size: number | null;
  state: 'PENDING' | 'READY';
  preview: 'image' | 'pdf' | null;
};

export type CommentDto = {
  id: string;
  /** APPROVAL: written on the record's approval, shown here and changed only there. */
  source: 'RECORD' | 'APPROVAL';
  author: { id: string; name: string };
  body: string | null;
  createdAt: string;
  deleted: { at: string; byName: string } | null;
  canDelete: boolean;
  files: FileDto[];
};
