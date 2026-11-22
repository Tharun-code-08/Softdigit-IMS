import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateGoodsIssueDto } from './create-goods-issue.dto';

export class UpdateGoodsIssueDto extends PartialType(OmitType(CreateGoodsIssueDto, ['idempotencyKey'] as const)) {}
