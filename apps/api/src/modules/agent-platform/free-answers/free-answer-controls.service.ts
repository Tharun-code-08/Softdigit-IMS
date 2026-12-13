import { Injectable } from '@nestjs/common';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';

export const FREE_ANSWER_CONTROLS_KEY = 'platform.free_answers';
export const LEARNED_MODES = ['off', 'shadow', 'enforce'] as const;
export type LearnedMode = (typeof LEARNED_MODES)[number];

/** What a platform admin set for free answers, stored as one system setting. */
export type FreeAnswerControls = {
  /** The kill switch: false sends every question to the model (the old WhatsApp greeting and help replies stay). */
  enabled: boolean;
  /** Stored model answers; null keeps FREE_ANSWER_CACHE_MODE. */
  learned: LearnedMode | null;
  /** Whether answers that several workspaces agree on are shared with all of them. */
  sharing: boolean;
};

export const DEFAULT_FREE_ANSWER_CONTROLS: FreeAnswerControls = { enabled: true, learned: null, sharing: true };

/** Anything malformed falls back to the default for that field. */
export function parseFreeAnswerControls(value: unknown): FreeAnswerControls {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    enabled: v.enabled !== false,
    learned: LEARNED_MODES.includes(v.learned as LearnedMode) ? (v.learned as LearnedMode) : null,
    sharing: v.sharing !== false,
  };
}

/** A change reaches every API instance within this long. */
const TTL_MS = 15_000;

@Injectable()
export class FreeAnswerControlsService {
  private cached: { at: number; value: FreeAnswerControls } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<FreeAnswerControls> {
    if (this.cached && Date.now() - this.cached.at < TTL_MS) return this.cached.value;
    const row = await TenantContext.runWithSystemAccess(async () =>
      this.prisma.systemSetting.findUnique({ where: { key: FREE_ANSWER_CONTROLS_KEY }, select: { value: true } }),
    );
    const value = parseFreeAnswerControls(row?.value);
    this.cached = { at: Date.now(), value };
    return value;
  }

  clearCache(): void {
    this.cached = null;
  }
}
