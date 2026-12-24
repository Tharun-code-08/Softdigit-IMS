import { refusal } from '../api/stand-in';
import { NOW } from '../data/sample';
import { FILE_TYPES, fileProblem } from './document-text';
import type { EmployeeDocument, NewDocument } from './document-types';

/* Documents in memory. The files of the made-up ones are drawn when somebody opens them. */
const ME = 'Suganya Natarajan';
const MOST = 50;
type Stored = EmployeeDocument & { employeeId: string; key: string; file: File | null };

const made = (id: string, patch: Partial<Stored> & Pick<Stored, 'kind' | 'addedAt'>): Stored =>
  ({ id, version: 1, key: id, employeeId: 'EMP-00011', title: null, endsOn: null, type: 'PDF', size: 186_000, addedBy: ME, deleted: null, file: null, ...patch });

let store: Stored[];
export function resetDocuments() {
  store = [
    made('d1', { kind: 'CERTIFICATE', title: 'Retail training', type: 'PNG', size: 640_000, addedAt: '2026-03-02T11:05' }),
    made('d2', { kind: 'ID_PROOF', title: 'Driving licence', type: 'JPEG', size: 1_420_000, endsOn: '2027-01-10', addedAt: '2025-03-01T10:40' }),
    made('d3', { kind: 'CONTRACT', title: 'Training contract', endsOn: '2025-02-28', addedAt: '2024-03-04T09:35' }),
    made('d4', { kind: 'APPOINTMENT_LETTER', addedAt: '2024-03-04T09:30' }),
    made('d5', { kind: 'BANK_PROOF', type: 'JPEG', addedAt: '2024-03-04T09:20', deleted: { by: ME, at: '2024-03-05T10:00', reason: 'It belonged to somebody else' } }),
  ];
}

const shown = ({ id, version, kind, title, endsOn, type, size, addedBy, addedAt, deleted }: Stored): EmployeeDocument => ({ id, version, kind, title, endsOn, type, size, addedBy, addedAt, deleted });
/** `version`: the one it was opened with. As on the server, not checked when none is sent. */
function find(employeeId: string, id: string, version?: number) {
  const document = store.find((entry) => entry.id === id && entry.employeeId === employeeId);
  if (!document || document.deleted) throw refusal('NOT_FOUND', 'This document is not there any more.');
  if (version !== undefined && version !== document.version) throw refusal('CHANGED_MEANWHILE', `Changed by ${ME} in the meantime. Close this window and open it again.`, undefined, { by: ME, at: NOW });
  return document;
}

/** Newest first, deleted ones last. */
export const listDocuments = (employeeId: string) => store
  .filter((entry) => entry.employeeId === employeeId)
  .sort((a, b) => Number(Boolean(a.deleted)) - Number(Boolean(b.deleted)) || b.addedAt.localeCompare(a.addedAt))
  .map(shown);

export function addDocument(employeeId: string, { file, kind, title, endsOn, aadhaarCovered, key }: NewDocument): EmployeeDocument {
  const same = store.find((entry) => entry.key === key);
  if (same) return shown(same);
  const problem = fileProblem(file);
  if (problem) throw refusal('BAD_DOCUMENT', problem, 'file');
  if (kind === 'ID_PROOF' && !aadhaarCovered) throw refusal('COVER_AADHAAR', 'Cover the first eight digits of an Aadhaar number first.', 'aadhaarCovered');
  if (store.filter((entry) => entry.employeeId === employeeId && !entry.deleted).length >= MOST) throw refusal('TOO_MANY_DOCUMENTS', `One person can have ${MOST} documents. Delete one first.`);
  const document = made(`d${store.length + 1}`, { employeeId, key, kind, title: title || null, endsOn: endsOn || null, type: FILE_TYPES[file.type as keyof typeof FILE_TYPES], size: file.size, addedAt: NOW, file });
  store.push(document);
  return shown(document);
}

export function changeDocument(employeeId: string, id: string, { version, title, endsOn }: { version?: number; title: string | null; endsOn: string | null }): EmployeeDocument {
  const document = find(employeeId, id, version);
  return shown(Object.assign(document, { version: document.version + 1, title, endsOn }));
}

export function deleteDocument(employeeId: string, id: string, reason: string, version?: number): EmployeeDocument {
  const document = find(employeeId, id, version);
  return shown(Object.assign(document, { version: document.version + 1, title: null, file: null, deleted: { by: ME, at: NOW, reason } }));
}

/** The file itself. */
export function openDocument(employeeId: string, id: string): Blob {
  const document = find(employeeId, id);
  if (document.file) return document.file;
  if (document.type === 'PDF') return new Blob(['%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>'], { type: 'application/pdf' });
  return new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#eef2f6"/><text x="320" y="205" font-family="sans-serif" font-size="24" text-anchor="middle" fill="#475569">Made-up picture</text></svg>'], { type: 'image/svg+xml' });
}

resetDocuments();
