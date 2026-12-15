import { api, unwrap } from './api';

export type PlanKey = 'TRIAL' | 'PRO' | 'PLUS';
export type PlanLimitsRow = { maxUsers: number | null; maxWarehouses: number | null; maxSkus: number | null; maxIntegrations: number | null; [k: string]: unknown };
export type PlansView = {
  plans: PlanKey[];
  features: { feature: string; plans: Record<PlanKey, boolean> }[];
  limits: Record<PlanKey, PlanLimitsRow>;
  trial: { daysNow: number; daysNewPricing: number; documentCaps: Record<string, { limit: number; label: string }> };
  aiAllowanceCents: Record<PlanKey, number>;
  imports: Record<string, unknown>;
  customFieldsPerModule: Record<PlanKey, number>;
  mailPerDay: { workspaceAddress: Record<PlanKey, number>; platformRelay: Record<PlanKey, number> };
  serverOverrides: { name: string; value: string }[];
  perShop: { enterpriseRecords: number; featureGrantsInForce: number };
};
export type FeatureGrant = {
  id: string;
  reason: string;
  endsAt: string | null;
  grantedByEmail: string;
  createdAt: string;
  updatedAt: string;
  revokedAt: string | null;
  revokedByEmail: string | null;
  state: 'active' | 'ended' | 'revoked';
};
export type ShopFeatures = { plan: PlanKey; features: { feature: string; inPlan: boolean; granted: boolean; grant: FeatureGrant | null }[] };

const tenant = (id: string) => `/platform/tenants/${encodeURIComponent(id)}`;

export const plansApi = {
  async plans() {
    return unwrap<PlansView>((await api.get('/platform/plans')).data);
  },
  async shop(companyId: string) {
    return unwrap<ShopFeatures>((await api.get(`${tenant(companyId)}/feature-grants`)).data);
  },
  async grant(companyId: string, body: { feature: string; reason: string; requestId: string; endsAt?: string }) {
    return unwrap<ShopFeatures & { replayed: boolean }>((await api.post(`${tenant(companyId)}/feature-grants`, body)).data);
  },
  async revoke(companyId: string, feature: string, body: { reason: string; requestId: string }) {
    return unwrap<ShopFeatures & { replayed: boolean; changed: boolean }>((await api.post(`${tenant(companyId)}/feature-grants/${encodeURIComponent(feature)}/revoke`, body)).data);
  },
};

/** A feature key as a reader would say it: e_way_bills → E way bills. */
export function featureLabel(key: string): string {
  const s = key.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
