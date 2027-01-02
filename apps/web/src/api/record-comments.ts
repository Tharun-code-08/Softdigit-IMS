import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

export type RecordKind =
  | 'material-requests'
  | 'purchase-orders'
  | 'goods-receipts'
  | 'products'
  | 'goods-issues'
  | 'returns/supplier'
  | 'stock-transfers'
  | 'stocktakes'
  | 'sales-quotations'
  | 'sales-orders'
  | 'delivery-notes'
  | 'crm/leads'
  | 'crm/deals'
  | 'crm/complaints'
  | 'supplier-bills'
  | 'damaged-stock';

export type CommentFile = {
  id: string;
  key: string;
  name: string;
  size: number | null;
  state: 'PENDING' | 'READY';
  preview: 'image' | 'pdf' | null;
};

export type RecordComment = {
  id: string;
  /** APPROVAL: written on the record's approval, shown here and changed only there. */
  source: 'RECORD' | 'APPROVAL';
  author: { id: string; name: string };
  body: string | null;
  createdAt: string;
  deleted: { at: string; byName: string } | null;
  canDelete: boolean;
  files: CommentFile[];
};

export type NewComment = { key: string; body: string; files: { key: string; name: string; size: number }[]; mentions?: string[] };

/** An upload may take far longer than an ordinary request. */
const UPLOAD_TIMEOUT_MS = 120_000;

const comments = (kind: RecordKind, recordId: string) => `/${kind}/${recordId}/comments`;
const file = (kind: RecordKind, recordId: string, commentId: string, fileId: string) =>
  `${comments(kind, recordId)}/${commentId}/files/${fileId}`;

export const recordCommentsApi = {
  list: async (kind: RecordKind, recordId: string): Promise<RecordComment[]> => {
    const rows = apiData<RecordComment[]>(await api.get(comments(kind, recordId)));
    return Array.isArray(rows) ? rows : [];
  },
  /** Who can be told with an @ on this record. */
  people: async (kind: RecordKind, recordId: string) => apiData<{ id: string; name: string }[]>(await api.get(`${comments(kind, recordId)}/people`)),
  add: async (kind: RecordKind, recordId: string, comment: NewComment): Promise<RecordComment> =>
    apiData<RecordComment>(await api.post(comments(kind, recordId), comment)),
  upload: async (kind: RecordKind, recordId: string, commentId: string, fileId: string, content: File) => {
    const form = new FormData();
    form.append('file', content);
    await api.post(file(kind, recordId, commentId, fileId), form, { timeout: UPLOAD_TIMEOUT_MS });
  },
  download: async (kind: RecordKind, recordId: string, commentId: string, fileId: string): Promise<Blob> =>
    (await api.get(file(kind, recordId, commentId, fileId), { responseType: 'blob', timeout: UPLOAD_TIMEOUT_MS })).data,
  remove: (kind: RecordKind, recordId: string, commentId: string) => api.delete(`${comments(kind, recordId)}/${commentId}`),
  removeFile: (kind: RecordKind, recordId: string, commentId: string, fileId: string) =>
    api.delete(file(kind, recordId, commentId, fileId)),
};
