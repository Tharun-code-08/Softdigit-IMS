import type { GlAccountType, GlRootType } from '@prisma/client';

/** One account (or group) in a chart template. Children inherit the root's root type. */
export type ChartTemplateNode = {
  code: string;
  name: string;
  /** Stable name later slices map default accounts to; unique within a template. */
  key?: string;
  type?: GlAccountType;
  group?: boolean;
  /** Set on the top-level nodes only. */
  rootType?: GlRootType;
  children?: ChartTemplateNode[];
};

export type ChartTemplate = {
  key: string;
  label: string;
  roots: ChartTemplateNode[];
};

/** A template account flattened in parent-before-child order, ready to insert. */
export type FlatTemplateAccount = {
  code: string;
  name: string;
  key: string | null;
  type: GlAccountType | null;
  isGroup: boolean;
  rootType: GlRootType;
  parentCode: string | null;
};

/**
 * Flatten a template so every parent comes before its children, and check it
 * is well formed: unique codes and keys, a root type on every top-level node,
 * children only under groups.
 */
export function flattenChartTemplate(template: ChartTemplate): FlatTemplateAccount[] {
  const out: FlatTemplateAccount[] = [];
  const codes = new Set<string>();
  const keys = new Set<string>();

  const visit = (node: ChartTemplateNode, rootType: GlRootType, parentCode: string | null) => {
    if (codes.has(node.code)) throw new Error(`Chart template ${template.key}: duplicate code ${node.code}`);
    codes.add(node.code);
    if (node.key) {
      if (keys.has(node.key)) throw new Error(`Chart template ${template.key}: duplicate key ${node.key}`);
      keys.add(node.key);
    }
    const isGroup = node.group === true;
    if (!isGroup && node.children?.length) {
      throw new Error(`Chart template ${template.key}: ${node.code} has children but is not a group`);
    }
    out.push({ code: node.code, name: node.name, key: node.key ?? null, type: node.type ?? null, isGroup, rootType, parentCode });
    for (const child of node.children ?? []) visit(child, rootType, node.code);
  };

  for (const root of template.roots) {
    if (!root.rootType) throw new Error(`Chart template ${template.key}: top-level ${root.code} has no root type`);
    if (root.group !== true) throw new Error(`Chart template ${template.key}: top-level ${root.code} must be a group`);
    visit(root, root.rootType, null);
  }
  return out;
}
