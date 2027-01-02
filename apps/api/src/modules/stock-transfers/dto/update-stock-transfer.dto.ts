import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateStockTransferDto } from './create-stock-transfer.dto';

/**
 * Editing a draft transfer: any of its details, and its lines (sent whole, they replace the old ones). The material
 * request it was made from and the create key stay as they are.
 */
export class UpdateStockTransferDto extends PartialType(OmitType(CreateStockTransferDto, ['idempotencyKey', 'materialRequestId'] as const)) {}
