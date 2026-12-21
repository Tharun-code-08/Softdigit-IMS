import { ConfigService } from '@nestjs/config';

const num = (config: ConfigService, key: string, fallback: number, min: number, max: number) => {
  const raw = Number(config.get(key));
  return Number.isFinite(raw) && raw >= min && raw <= max ? Math.floor(raw) : fallback;
};

/** Support settings, each with a safe default. Documented in .env.example. */
export function supportConfig(config: ConfigService) {
  return {
    /** Monthly platform budget for support bot calls, in US cents. Past it, chats go straight to a person. */
    aiMonthlyCapCents: num(config, 'SUPPORT_AI_MONTHLY_CAP_CENTS', 2_500, 0, 10_000_000),
    /** Days a finished conversation's messages and notes are kept. */
    retentionDays: num(config, 'SUPPORT_RETENTION_DAYS', 365, 30, 3_650),
    /** Minutes from hand-over to the first reply by a person before it counts as overdue. */
    firstResponseMinutes: num(config, 'SUPPORT_FIRST_RESPONSE_MINUTES', 240, 5, 10_080),
    /** Minutes an admin may hold a chat without replying before the sweep warns them. */
    agentTimeoutMinutes: num(config, 'SUPPORT_AGENT_TIMEOUT_MINUTES', 120, 15, 10_080),
    /** Minutes of held silence after the warning before the sweep releases the chat back to the queue. */
    agentReleaseMinutes: num(config, 'SUPPORT_AGENT_RELEASE_MINUTES', 480, 30, 10_080),
    /** Hours between repeat alerts for a hand-over still awaiting its first reply (each also raises the priority). */
    overdueRealertHours: num(config, 'SUPPORT_OVERDUE_REALERT_HOURS', 24, 1, 168),
    /** New hand-overs are pointed at the least busy platform admin, when set to 'true'. */
    autoAssign: String(config.get('SUPPORT_AUTO_ASSIGN') ?? '').trim().toLowerCase() === 'true',
    /** Days a resolved conversation can be reopened before it closes. */
    reopenDays: num(config, 'SUPPORT_REOPEN_DAYS', 7, 1, 90),
    /** Seconds the bot may take for one reply before the chat goes to a person. */
    botTimeoutSeconds: num(config, 'SUPPORT_BOT_TIMEOUT_SECONDS', 45, 5, 300),
    /** A customer message the bot has not answered after this many seconds (a restart, a crash) goes to a person. */
    stuckSeconds: num(config, 'SUPPORT_STUCK_SECONDS', 120, 30, 3_600),
    /** Where the admin app is, for the link in hand-over emails. Unset: the email says where to look instead. */
    adminUrl: String(config.get('ADMIN_PUBLIC_URL') ?? '').trim().replace(/\/+$/, ''),
  };
}
export type SupportConfig = ReturnType<typeof supportConfig>;

export const MESSAGE_MAX = 4_000;
export const NOTE_MAX = 4_000;
