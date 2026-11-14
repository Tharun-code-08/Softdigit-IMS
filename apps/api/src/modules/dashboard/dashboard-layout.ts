import { z } from 'zod';

export const dashboardWidgets = ['kpis', 'movement', 'categories', 'receipts', 'issues', 'top-products', 'low-stock', 'attention'] as const;
export type DashboardWidget = (typeof dashboardWidgets)[number];
export const widgetSchema = z.object({ id: z.enum(dashboardWidgets), position: z.number().int().min(0).max(99), pinned: z.boolean().default(false) }).strict();
export const layoutSchema = z.object({ widgets: z.array(widgetSchema).max(dashboardWidgets.length).superRefine((items, ctx) => {
  const ids = new Set(items.map((item) => item.id));
  if (ids.size !== items.length) ctx.addIssue({ code: 'custom', message: 'Duplicate widgets are not allowed' });
}) }).strict();
export type DashboardLayout = z.infer<typeof layoutSchema>;
export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayout = { widgets: dashboardWidgets.map((id, position) => ({ id, position, pinned: false })) };
export function parseDashboardLayout(input: unknown): DashboardLayout { return layoutSchema.parse(input); }

export const WIDGET_POLICY: Record<DashboardWidget, { permission: string; module: string }> = {
  kpis: { permission: 'report:view', module: 'dashboard' },
  movement: { permission: 'report:view', module: 'dashboard' },
  categories: { permission: 'report:view', module: 'dashboard' },
  receipts: { permission: 'goods_receipt:read', module: 'goods-receipts' },
  issues: { permission: 'goods_issue:read', module: 'goods-issues' },
  'top-products': { permission: 'product:read', module: 'products' },
  'low-stock': { permission: 'report:view', module: 'reports' },
  attention: { permission: 'report:view', module: 'dashboard' },
};

export function visibleWidgets(layout: DashboardLayout, permissions: string[], modules: Record<string, { enabled?: boolean }> = {}): DashboardLayout {
  const allowed = layout.widgets.filter((widget) => permissions.includes(WIDGET_POLICY[widget.id].permission) && modules[WIDGET_POLICY[widget.id].module]?.enabled !== false);
  return { widgets: allowed.sort((a, b) => a.position - b.position).map((widget, position) => ({ ...widget, position })) };
}
