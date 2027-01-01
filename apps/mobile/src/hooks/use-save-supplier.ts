import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { idempotencyHeaders } from '@/lib/save-once';

export type SavedSupplier = { id: string; supplierName: string };
type Body = Record<string, unknown>;

/** A new supplier; the key makes a retry return the one already added. */
export const postSupplier = async (body: Body, key: string): Promise<SavedSupplier> => unwrapData<SavedSupplier>((await api.post('/suppliers', body, { headers: idempotencyHeaders(key) })).data);

/** Changes a supplier. Sending the same twice changes nothing more, so it needs no key. */
export const patchSupplier = async (id: string, body: Body): Promise<SavedSupplier> => unwrapData<SavedSupplier>((await api.patch(`/suppliers/${id}`, body)).data);
