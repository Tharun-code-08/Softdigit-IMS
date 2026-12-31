import { BadRequestException, Body, ConflictException, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { TenantContext } from '../../common/tenant/tenant-context';
import { CrmSetupService } from '../crm/setup/crm-setup.service';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { draftPrompt, parseDraft } from './automation-draft';
import { CrmModelService } from './model.service';

const draftSchema = z.strictObject({ document: z.unknown(), words: z.string().trim().min(10, 'Describe it in a sentence or two').max(1000) });

const unavailable = () => new ConflictException({ code: 'AI_UNAVAILABLE', message: 'The AI cannot be used for this company just now' });

/** An automation drawn from a description, for the SoftDigit team (#1095). Nothing is saved: it goes into the editor. */
@ApiTags('platform')
@Controller('platform/tenants/:companyId/crm-setup')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 20 } })
export class PlatformCrmDraftController {
  constructor(
    private readonly setups: CrmSetupService,
    private readonly models: CrmModelService,
  ) {}

  @Post('draft-automation')
  @HttpCode(200)
  @ApiOperation({ summary: 'An automation drawn from a description, switched off. Nothing is saved' })
  async draft(@Param('companyId', new ParseUUIDPipe()) companyId: string, @Body() body: unknown) {
    const input = draftSchema.safeParse(body);
    if (!input.success) throw new BadRequestException(input.error.issues[0].message);
    const { words } = input.data;
    // As the customer's company, so row-level security keeps the work inside it and the use counts as theirs.
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const { setup, choices } = await this.setups.draftContext(companyId, input.data.document);
      const model = (await this.models.hasRoom(companyId, setup.ai.monthlyRuns, new Date())) ? await this.models.ready(companyId) : null;
      if (!model) throw unavailable();
      const taken = setup.automations.map((one) => one.key);
      const { answer, away } = await this.models.ask({ companyId, shopId: null, leadId: null, kind: 'ASSIST', model, ...draftPrompt(words, setup, choices), maxTokens: 2000, attempts: 2, parse: (text) => parseDraft(words, text, choices, taken) });
      if (away) throw unavailable();
      if (!answer) throw new ConflictException({ code: 'AI_NO_DRAFT', message: 'The AI did not draw something that can be used. Say it another way, or build it by hand.' });
      return 'cannot' in answer ? { automation: null, reason: answer.cannot } : { automation: answer.automation, reason: null };
    });
  }
}
