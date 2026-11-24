import { Body, Controller, ForbiddenException, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { AuthenticatedOnly } from '@/common/decorators/authenticated-only.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { AiOrchestratorService, IN_APP_HISTORY_LIMIT, type InAppReply } from '../ai/ai-orchestrator.service';

export class AssistantTurnDto {
  @ApiProperty({ enum: ['user', 'assistant'] })
  @IsIn(['user', 'assistant'])
  role!: 'user' | 'assistant';

  @ApiProperty()
  @IsString()
  @MaxLength(4_000)
  text!: string;
}

export class AssistantChatDto {
  @ApiProperty({ description: 'What the user asked', example: 'Which products are low on stock?' })
  @IsString()
  @MinLength(1)
  @MaxLength(2_000)
  message!: string;

  @ApiPropertyOptional({ type: [AssistantTurnDto], description: `Earlier turns of this chat, oldest first (at most ${IN_APP_HISTORY_LIMIT})` })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(IN_APP_HISTORY_LIMIT)
  @ValidateNested({ each: true })
  @Type(() => AssistantTurnDto)
  history?: AssistantTurnDto[];
}

/**
 * The AI assistant panel in the web app. It answers as the signed-in user: tools are
 * filtered by their permissions and scoped to their company, and it only reads data.
 */
@ApiTags('agent-platform/assistant')
@ApiBearerAuth()
@Controller('assistant')
@AuthenticatedOnly('Any signed-in user may ask; every tool re-checks the user\'s own permissions and company scope')
export class AssistantController {
  constructor(private readonly orchestrator: AiOrchestratorService) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether the AI assistant is set up and answering' })
  status(): { available: boolean } {
    return { available: this.orchestrator.inAppAvailable() };
  }

  @Post('chat')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Ask the AI assistant a question about your business or the app' })
  async chat(@CurrentUser() user: RequestUser, @Body() dto: AssistantChatDto): Promise<InAppReply> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    const message = dto.message.trim();
    if (!message) throw new ForbiddenException('Ask a question to get an answer.');
    return this.orchestrator.respondInApp(user, dto.history ?? [], message);
  }
}
