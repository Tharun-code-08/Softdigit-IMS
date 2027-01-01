import { NO_SHOP, type ShopRef } from '@/lib/hr/shop-types';
import { formatLongDay } from '@/lib/hr/dates';
import { awayText } from '@/lib/hr/leave-text';
import type { Away } from '@/lib/hr/leave-types';

/** The list for the wall of the shop. Like the page it never says which leave it is. The website's features/hr/leave/AwayPage. */

/** Whose list it is, or undefined while the shops are not known. */
export function whereText(shopId: string | undefined, shops: readonly ShopRef[] | undefined): string | undefined {
  if (!shopId) return 'All shops';
  return shopId === NO_SHOP ? 'People without a shop' : shops?.find(({ id }) => id === shopId)?.name;
}

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "Monday, 28 December 2026. Main shop" */
export const awayTitle = (date: string, where: string | undefined) => [formatLongDay(date), where].filter(Boolean).join('. ');

export function awaySheet(people: readonly Away[], title: string): string {
  const rows = people.map((one) => `<tr><td><strong>${escaped(one.name)}</strong><br><span>${escaped(one.designation ?? one.employeeCode)}</span></td><td>${escaped(awayText(one))}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Who is away</title><style>
body { font-family: sans-serif; font-size: 12pt; margin: 16mm; color: #000; }
h1 { font-size: 18pt; margin: 0 0 2mm; }
p { margin: 0 0 6mm; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; vertical-align: top; padding: 2mm 0; border-bottom: 1px solid #999; }
tr { page-break-inside: avoid; }
span { font-size: 10pt; }
</style></head><body><h1>Who is away</h1><p>${escaped(title)}</p><table><thead><tr><th>Name</th><th>Away</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
}
