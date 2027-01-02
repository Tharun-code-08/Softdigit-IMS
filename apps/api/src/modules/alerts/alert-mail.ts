/** What the checks email to staff. The names are those of the switches in the email settings. */
export const ALERT_MAILS = ['lowStock', 'rfqDeadline', 'invoiceOverdue'] as const;
export type AlertMail = (typeof ALERT_MAILS)[number];

/**
 * Until when a shop has been told of one kind: of everything that was found up to `at`. `day` is that day in the calendar
 * of the company. Kept for each shop and kind, it holds all four rules:
 * - The first check of a shop emails nothing. It only writes this down.
 * - One email for each kind and shop a day at most.
 * - Only when something came up since.
 * - What comes up after the email of a day goes into the next one.
 */
export type ToldUntil = { day: string; at: string };
export type MailMemory = { shops: Record<string, Partial<Record<AlertMail, ToldUntil>>> };

/** In system_settings, one row for each company. */
export const memoryKey = (companyId: string) => `alerts_daily_v1:company-${companyId}`;

export function readMemory(value: unknown): MailMemory {
  const shops = value && typeof value === 'object' ? (value as Partial<MailMemory>).shops : undefined;
  return { shops: shops && typeof shops === 'object' ? { ...shops } : {} };
}

/** Since when something counts as new for a shop, or null when nothing is emailed now. */
export function newSince(memory: MailMemory, shopId: string, kind: AlertMail, today: string): ToldUntil | null {
  const told = memory.shops[shopId]?.[kind];
  return told && told.day < today ? told : null;
}

export type MailLine = { text: string; isNew: boolean };

const MOST_LINES = 20;
const TITLES: Record<AlertMail, (count: number) => string> = {
  lowStock: (count) => `Low stock: ${count} product${count === 1 ? '' : 's'}`,
  rfqDeadline: (count) => `RFQ deadline approaching: ${count} request${count === 1 ? '' : 's'}`,
  invoiceOverdue: (count) => `Overdue invoices: ${count}`,
};

/** One email with everything that is open, what is new first. */
export function alertMail(kind: AlertMail, lines: readonly MailLine[], shopName: string): { title: string; message: string } {
  const sorted = [...lines].sort((one, other) => Number(other.isNew) - Number(one.isNew)).map(({ text }) => text);
  const more = sorted.length - MOST_LINES;
  return {
    title: `${TITLES[kind](lines.length)} in ${shopName}`,
    message: [...sorted.slice(0, MOST_LINES), ...(more > 0 ? [`and ${more} more`] : [])].join('\n'),
  };
}
