import { BadRequestException, Body, ConflictException, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsUUID, ValidateIf } from 'class-validator';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { InboxService } from '../crm/inbox/inbox.service';
import { CrmFeature, CrmFeatureGuard } from '../crm/setup/crm-feature.guard';
import { assertFeature } from '../crm/setup/crm-features';
import { assistPrompt, parseAssist, unsafeReply, type AssistKind } from './chat';
import { masked } from './judgement';
import { CrmModelService } from './model.service';

export class ChatAssistDto {
  @IsIn(['summary', 'reply', 'translate']) kind!: AssistKind;
  @ValidateIf((dto: ChatAssistDto) => dto.kind === 'translate') @IsUUID() messageId?: string;
  @ValidateIf((dto: ChatAssistDto) => dto.kind === 'translate') @IsIn(['en', 'ta']) to?: 'en' | 'ta';
}

const unavailable = () => new ConflictException({ code: 'AI_UNAVAILABLE', message: 'The AI cannot be used just now' });

/** A summary, a suggested reply and a translation beside a chat (#1093). Nothing here is sent to anybody. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('aiChat')
@Controller('crm/inbox')
export class CrmAssistController {
  constructor(
    private readonly inbox: InboxService,
    private readonly models: CrmModelService,
  ) {}

  @RequirePermission('crm_lead:write')
  @Post(':id/assist')
  @HttpCode(200)
  async assist(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() { kind, messageId, to }: ChatAssistDto) {
    const chat = await this.inbox.words(user, id, messageId);
    assertFeature(chat.setup, 'inbox');
    const said = chat.messages.filter((one) => one.body).map((one) => ({ from: one.direction === 'IN' ? ('person' as const) : ('us' as const), text: one.body }));
    const message = chat.picked?.body;
    if (kind === 'translate' && !message) throw new BadRequestException('There are no words to translate in this message');
    if (kind === 'reply' && chat.ended) throw new ConflictException({ code: 'HANDED_OVER', message: 'This chat was handed to another shop' });
    if (said.length === 0) throw new BadRequestException('There are no words in this chat');

    const model = (await this.models.hasRoom(chat.companyId, chat.setup.ai.monthlyRuns, new Date())) ? await this.models.ready(chat.companyId) : null;
    if (!model) throw unavailable();
    const hidden = masked(message ?? '');
    const prompt = assistPrompt(kind, kind === 'translate' ? { message: hidden.text, to: to! } : { shopName: chat.shopName, messages: said });
    const { answer } = await this.models.ask({ companyId: chat.companyId, shopId: chat.shopId, leadId: null, kind: 'ASSIST', model, ...prompt, maxTokens: 800, attempts: 1, parse: parseAssist });
    if (!answer) throw unavailable();
    // A suggestion keeps to what the AI itself may say: a price is for a person to write.
    if (kind === 'reply' && unsafeReply(answer, [...said.map((one) => one.text), chat.setup.ai.about, chat.shopName]) !== null) {
      throw new ConflictException({ code: 'AI_UNSAFE', message: 'The suggestion said something only the shop may say. Please write this reply yourself.' });
    }
    return { text: kind === 'translate' ? hidden.restore(answer) : answer };
  }
}
