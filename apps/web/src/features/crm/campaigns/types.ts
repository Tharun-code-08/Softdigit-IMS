export type Condition =
  | { kind: 'bought'; category: string; days: number; not: boolean }
  | { kind: 'spent'; atLeast: number; days: number }
  | { kind: 'city'; anyOf: string[] }
  | { kind: 'group'; ids: string[] }
  | { kind: 'points'; atLeast: number }
  | { kind: 'field'; key: string; anyOf: string[] };
export type Definition = { all: Condition[] };
export type Segment = { id: string; name: string; shopId: string; definition: Definition };
export type SegmentInput = Omit<Segment, 'id'> & { id?: string };
export type Choices = { categories: string[]; groups: { id: string; name: string }[]; fields: { key: string; name: string }[] };
/** `people`: those of the customers who may be written to; `without`: why the others may not. */
export type Count = { customers: number; people: number; without: { noNumber: number; notAsked: number; stopped: number; sameNumber: number }; first: string[] };

export type CampaignState = 'DRAFT' | 'RUNNING' | 'STOPPED' | 'DONE';
export type Campaign = {
  id: string; name: string; state: CampaignState; stopReason: string | null; windowDays: number; shop: { id: string; name: string };
  segment: { id: string; name: string } | null; template: { id: string; title: string; body: string; variables: string[] } | null;
  people: number | null; cost: string | null; approvedAt: string | null; finishedAt: string | null; createdAt: string; mayApprove: boolean;
};
export type CampaignInput = { id?: string; name: string; shopId: string; segmentId: string; templateId: string; windowDays: number };
export type Preview = Count & { cost: string | null; aDay: number; problem: string | null };
export type Result = {
  campaign: Campaign;
  people: { waiting: number; sent: number; skipped: number; failed: number; unknown: number; delivered: number; read: number; answered: number; stopped: number };
  reasons: { note: string; people: number }[];
  leads: number;
  deals: { count: number; won: number };
  sales: { count: number; value: string; invoices: { id: string; number: string; date: string; customer: string; value: string }[] };
  counted: string;
};
