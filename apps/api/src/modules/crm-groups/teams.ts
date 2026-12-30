import type { Prisma } from '@prisma/client';

export type TeamNode = { id: string; parentId: string | null; isGroup: boolean; isActive: boolean; userId?: string | null };

/** A folder of the sales person tree is a team, and the login on the folder leads it, with the teams inside it. */
export function ledPeople(nodes: readonly TeamNode[], leaderId: string): string[] {
  const teams = new Set(nodes.filter((one) => one.isGroup && one.isActive && one.userId === leaderId).map((one) => one.id));
  const inside = (one: TeamNode) => one.parentId !== null && teams.has(one.parentId);
  for (let before = -1; before !== teams.size; ) {
    before = teams.size;
    for (const one of nodes) if (one.isGroup && one.isActive && inside(one)) teams.add(one.id);
  }
  return [...new Set(nodes.filter((one) => one.userId && one.isActive && one.userId !== leaderId && inside(one)).map((one) => one.userId!))];
}

/** Whether a leader gets people with this change of the tree that they did not have. */
export function leaderGains(before: readonly TeamNode[], after: readonly TeamNode[]): boolean {
  const leaders = new Set(after.flatMap((one) => (one.isGroup && one.userId ? [one.userId] : [])));
  return [...leaders].some((leader) => {
    const had = new Set(ledPeople(before, leader));
    return ledPeople(after, leader).some((userId) => !had.has(userId));
  });
}

/** The people this person leads now. */
export async function teamOfLeader(db: Pick<Prisma.TransactionClient, 'salesPerson'>, companyId: string, userId: string): Promise<string[]> {
  if ((await db.salesPerson.count({ where: { companyId, userId, isGroup: true, isActive: true } })) === 0) return [];
  return ledPeople(await db.salesPerson.findMany({ where: { companyId }, select: { id: true, parentId: true, isGroup: true, isActive: true, userId: true } }), userId);
}
