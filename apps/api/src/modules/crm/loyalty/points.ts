/** One line of a customer's points. Days as YYYY-MM-DD; `expiresOn` is the last day they can be used. */
export type PointsLine = { points: number; onDay: string; expiresOn: string | null };
export type Balance = { balance: number; /** What ends first, if it is not used before. */ ends: { points: number; on: string } | null };

const soonest = (a: { expiresOn: string | null }, b: { expiresOn: string | null }) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999');

/**
 * What a customer has today. Used points are taken from those that end first, and only from those that had not ended on that
 * day. When a sale comes back after its points were used, the customer owes them: the next points pay that first, and until
 * then the balance is below zero. The lines come in the order they were written for each day.
 */
export function balanceOn(lines: PointsLine[], today: string): Balance {
  const lots: { points: number; expiresOn: string | null }[] = [];
  let owed = 0;
  const byDay = lines.map((line, i) => ({ ...line, i })).sort((a, b) => a.onDay.localeCompare(b.onDay) || a.i - b.i);
  for (const { points, onDay, expiresOn } of byDay) {
    if (points >= 0) {
      const paid = Math.min(owed, points);
      owed -= paid;
      if (points > paid) lots.push({ points: points - paid, expiresOn });
      continue;
    }
    let left = -points;
    for (const lot of lots.filter((one) => one.expiresOn === null || one.expiresOn >= onDay).sort(soonest)) {
      const taken = Math.min(lot.points, left);
      lot.points -= taken;
      left -= taken;
    }
    owed += left;
  }
  const good = lots.filter((one) => one.points > 0 && (one.expiresOn === null || one.expiresOn >= today)).sort(soonest);
  const first = good[0]?.expiresOn ?? null;
  return {
    balance: good.reduce((sum, one) => sum + one.points, 0) - owed,
    ends: first && owed === 0 ? { points: good.filter((one) => one.expiresOn === first).reduce((sum, one) => sum + one.points, 0), on: first } : null,
  };
}

/** The last day points of this day can be used. The 31st of January plus one month is the last of February. */
export function lastDay(onDay: string, months: number | null): string | null {
  if (months === null) return null;
  const [year, month, day] = onDay.split('-').map(Number) as [number, number, number];
  const end = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, end))).toISOString().slice(0, 10);
}
