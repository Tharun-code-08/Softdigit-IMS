import { ApiProperty } from '@nestjs/swagger';
import { HrRequestTurn } from '@prisma/client';
import type { DeciderView } from './request-people';

/** What the answers about requests have in common, for the website and for the app. */
export class RequestDeciderDto implements DeciderView {
  @ApiProperty({ enum: HrRequestTurn, description: 'OWNER: every Owner of the company can decide' })
  as!: HrRequestTurn;

  @ApiProperty({ type: String, nullable: true, description: 'Null when the login is gone', example: 'Ravi Kumar' })
  name!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Shop manager' })
  designation!: string | null;
}
