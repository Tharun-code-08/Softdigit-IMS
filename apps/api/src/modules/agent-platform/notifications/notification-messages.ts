/**
 * The wording of the scheduled messages when we are free to write it: Meta lets a business send ordinary text only
 * within 24 hours of the person's last message. Outside that, an approved template is sent instead.
 *
 * Several wordings each, chosen by a seed (company, person, day), so the same morning never reads two ways on a retry
 * and two mornings rarely read the same.
 */

export type SummaryFigures = { name: string; company: string; day: string; orders: number; revenue: string; lowStock: number; overdue: number };

const firstName = (name: string): string => name.trim().split(/\s+/)[0] || 'there';
const count = (n: number, one: string, many: string): string => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

export function pick<T>(options: readonly T[], seed: string): T {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return options[hash % options.length]!;
}

/** What is worth acting on, each with the words to send back. */
function watchLines(f: Pick<SummaryFigures, 'lowStock' | 'overdue'>): string {
  const lines: string[] = [];
  if (f.lowStock > 0) lines.push(`📦 ${count(f.lowStock, 'item is', 'items are')} running low. Reply *low stock* to see them.`);
  if (f.overdue > 0) lines.push(`⏰ ${count(f.overdue, 'invoice is', 'invoices are')} overdue. Reply *overdue* to see who owes you.`);
  return lines.length ? lines.join('\n') : '✅ Stock and payments look fine today.';
}

export function dailySummaryText(f: SummaryFigures, seed: string): string {
  const name = firstName(f.name);
  const sales = `${count(f.orders, 'new sales order', 'new sales orders')} worth *₹${f.revenue}*`;
  const quiet = f.orders === 0;
  const openings = quiet
    ? [
        `Good morning ${name} ☀️ ${f.day} was a quiet one at ${f.company}: no new sales orders.`,
        `Morning ${name} 👋 No new sales orders at ${f.company} on ${f.day}. A good day to tidy up what's pending.`,
        `Hi ${name}, a calm ${f.day} at ${f.company}, with no new sales orders.`,
      ]
    : [
        `Good morning ${name} ☀️ ${f.company} took ${sales} on ${f.day}.`,
        `Morning ${name} 👋 Here's ${f.day} at ${f.company}: ${sales}.`,
        `Hi ${name}, nice going 📈 ${f.company} booked ${sales} on ${f.day}.`,
      ];
  return `${pick(openings, seed)}\n\n${watchLines(f)}`;
}

export function lowStockText(f: { name: string; company: string; items: string[]; more: number }, seed: string): string {
  const name = firstName(f.name);
  const total = f.items.length + f.more;
  const opening = pick(
    [
      `Heads up ${name}: ${count(total, 'item needs', 'items need')} restocking at ${f.company}.`,
      `${name}, time to reorder 📦 ${count(total, 'item is', 'items are')} at or below the minimum at ${f.company}.`,
      `Quick stock check for ${f.company}, ${name}: ${count(total, 'item is', 'items are')} running low.`,
    ],
    seed,
  );
  const rest = f.more > 0 ? `\n…and ${f.more.toLocaleString('en-IN')} more.` : '';
  return `${opening}\n\n${f.items.join('\n')}${rest}\n\nWant a purchase order for these? Just tell me the supplier.`;
}

export function overdueText(f: { name: string; company: string; customers: number; total: string; oldestDays: number }, seed: string): string {
  const name = firstName(f.name);
  const owed = `${count(f.customers, 'customer owes', 'customers owe')} ${f.company} *₹${f.total}*`;
  return pick(
    [
      `${name}, a payment nudge 💰 ${owed}, the oldest ${count(f.oldestDays, 'day', 'days')} past due.\n\nReply *overdue* to see who to call first.`,
      `Money waiting, ${name}: ${owed}. The longest wait is ${count(f.oldestDays, 'day', 'days')}.\n\nReply *overdue* for the list.`,
      `Hi ${name}, worth a few calls this week 📞 ${owed}, some ${count(f.oldestDays, 'day', 'days')} late.\n\nReply *overdue* to see them.`,
    ],
    seed,
  );
}
