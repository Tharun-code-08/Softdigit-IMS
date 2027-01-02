import type { Logger } from '@nestjs/common';
import { AiModelRole, type AiUsagePurpose } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { microsToCents } from '../ai/usage/model-cost';
import type { UsageLimitService } from '../ai/usage/usage-limit.service';
import type { SpeechToTextService } from './speech-to-text.service';

export type HeardSpeech = {
  companyId: string;
  userId: string;
  seconds: number;
  purpose: AiUsagePurpose;
  /** 1 where the question itself follows as a turn of its own: the daily count of a company's questions counts the rows with round 0. */
  round?: 1;
};

/** Puts what was heard onto the person's monthly AI allowance. Never throws: the words are there, and are given. */
export async function chargeSpeech(usage: Pick<UsageLimitService, 'record'>, speech: Pick<SpeechToTextService, 'costMicros' | 'model' | 'providerName'>, logger: Pick<Logger, 'error'>, heard: HeardSpeech): Promise<void> {
  const costMicros = speech.costMicros(heard.seconds);
  try {
    await TenantContext.run({ companyId: heard.companyId, inRLSTx: false, systemAccess: false }, () =>
      usage.record({
        companyId: heard.companyId,
        conversationId: null,
        userId: heard.userId,
        model: speech.model(),
        role: AiModelRole.INTENT,
        purpose: heard.purpose,
        ...(heard.round ? { round: heard.round } : {}),
        provider: speech.providerName(),
        inputTokens: 0,
        outputTokens: 0,
        costMicros,
        costCents: microsToCents(costMicros),
        toolDurationMs: null,
        toolErrors: 0,
        durationMs: Math.round(heard.seconds * 1000),
      }),
    );
  } catch (err) {
    logger.error(`Failed to record the usage of heard speech: ${err instanceof Error ? err.message : String(err)}`);
  }
}
