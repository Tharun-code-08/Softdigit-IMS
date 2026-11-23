/**
 * B2.2: trees of customer groups, territories and sales persons are small (a company has tens of
 * nodes), so they are read whole and walked in memory.
 */
export type TreeNode = { id: string; parentId: string | null };

/** The node and the nodes above it, nearest first (a broken loop stops the walk). */
export function selfAndAncestors(id: string, nodes: readonly TreeNode[]): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  let at: string | null = id;
  while (at && byId.has(at) && !out.includes(at)) {
    out.push(at);
    at = byId.get(at)!.parentId;
  }
  return out;
}

/** The node and every node under it. */
export function selfAndDescendants(id: string, nodes: readonly TreeNode[]): string[] {
  const children = new Map<string, string[]>();
  for (const n of nodes) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  const out: string[] = [];
  const stack = [id];
  while (stack.length) {
    const at = stack.pop()!;
    if (out.includes(at)) continue;
    out.push(at);
    stack.push(...(children.get(at) ?? []));
  }
  return out;
}

/** Whether putting `id` under `parentId` would make a loop (the parent is the node or under it). */
export function makesLoop(id: string, parentId: string | null, nodes: readonly TreeNode[]): boolean {
  return Boolean(parentId) && selfAndDescendants(id, nodes).includes(parentId!);
}
