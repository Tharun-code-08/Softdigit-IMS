/** B2.2: trees of customer groups, territories and sales persons, as the screens show them. */
export type TreeItem = { id: string; name: string; parentId: string | null; isGroup: boolean; isActive: boolean };

/** "All customers › Wholesale › Retail chains" for a node (a broken loop stops the walk). */
export function pathOf(id: string | null | undefined, nodes: readonly TreeItem[]): string {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const names: string[] = [];
  const seen = new Set<string>();
  let at = id ? byId.get(id) : undefined;
  while (at && !seen.has(at.id)) {
    seen.add(at.id);
    names.unshift(at.name);
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }
  return names.join(' › ');
}

/** The tree in display order (each folder followed by what it holds, by name), with each node's depth. */
export function flattenTree<T extends TreeItem>(nodes: readonly T[]): { node: T; depth: number }[] {
  const children = new Map<string | null, T[]>();
  const ids = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    const parent = n.parentId && ids.has(n.parentId) ? n.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  for (const list of children.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  const out: { node: T; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const n of children.get(parent) ?? []) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      out.push({ node: n, depth });
      walk(n.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** The node and everything under it (a folder cannot move into these). */
export function selfAndBelow(id: string, nodes: readonly TreeItem[]): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of nodes) {
      if (n.parentId && out.has(n.parentId) && !out.has(n.id)) {
        out.add(n.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Nodes a customer or document can name (active, not folders), labelled with their path. */
export function assignableOptions(nodes: readonly TreeItem[]): { id: string; label: string }[] {
  return nodes
    .filter((n) => !n.isGroup && n.isActive)
    .map((n) => ({ id: n.id, label: pathOf(n.id, nodes) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
