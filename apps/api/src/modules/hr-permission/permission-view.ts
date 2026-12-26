import type { HrPermissionRequest, HrRequest, Prisma } from '@prisma/client';
import { companyTimeZone } from '../../common/utils/tenant-today';
import type { DeciderView } from '../hr-leave/request-people';
import { lengthOf, paidOf, type PermissionLimits } from './permission-count';
import { countOf, usedBefore, type PermissionCount } from './permission-plan';
import { byEmployee, loadOpenPermissions, loadWorkDays, monthAround, spanOn } from './permission.loader';

type Tx = Prisma.TransactionClient;
type Row = Pick<HrRequest, 'id' | 'employeeId' | 'status' | 'receivedAt'> & { permission: HrPermissionRequest | null };

/**
 * What each permission takes: now while it waits, and what was written down once it is decided. `toPerson`: the person also sees
 * what of the month other requests would take that wait since before; whoever decides sees what is approved.
 */
export async function permissionCounts(db: Tx, companyId: string, rows: Row[], { toPerson = false, decidesOf = () => null }: { toPerson?: boolean; decidesOf?: (id: string) => DeciderView | null } = {}): Promise<Map<string, PermissionCount>> {
  if (!rows.length) return new Map();
  const dates = rows.map(({ permission }) => permission!.date.getTime());
  const [first, last] = [monthAround(new Date(Math.min(...dates)))[0], monthAround(new Date(Math.max(...dates)))[1]];
  const ids = [...new Set(rows.map(({ employeeId }) => employeeId))];
  const waiting = rows.filter(({ status }) => status === 'WAITING');
  const [open, timeZone, dayOf] = await Promise.all([
    loadOpenPermissions(db, companyId, ids, first, last), companyTimeZone(db, companyId),
    waiting.length ? loadWorkDays(db, companyId, [...new Set(waiting.map(({ employeeId }) => employeeId))], new Date(Math.min(...dates)), new Date(Math.max(...dates))) : () => undefined,
  ]);
  const openOf = byEmployee(open);
  return new Map(rows.map(({ id, employeeId, status, receivedAt, permission }) => {
    const { date, longestMinutes, perMonth, paidMinutes, unpaidMinutes, monthUsed } = permission!;
    const [from, to] = monthAround(date);
    const ofMonth = (openOf.get(employeeId) ?? []).filter((one) => one.date >= from && one.date <= to);
    const used = usedBefore(ofMonth, { requestId: id, sentBefore: toPerson ? receivedAt : null });
    const limits: PermissionLimits = { longestMinutes, perMonth };
    const stored = { minutes: paidMinutes + unpaidMinutes, unpaidMinutes, monthUsed };
    const found = status === 'WAITING' ? spanOn(dayOf(employeeId, date), permission!, timeZone) : null;
    const minutes = found ? lengthOf(found.span, found.shift) : stored.minutes;
    return [id, countOf({ used, limits, ...(status === 'WAITING' ? { minutes, ...paidOf(minutes, used, limits) } : stored) }, { decides: decidesOf(id) })];
  }));
}
