import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { idempotencyHeaders } from '@/lib/save-once';

export type SavedCustomer = { id: string; customerName: string };
type Body = Record<string, unknown>;

/** A new customer; the key makes a retry return the one already added. */
export const postCustomer = async (body: Body, key: string): Promise<SavedCustomer> => unwrapData<SavedCustomer>((await api.post('/customers', body, { headers: idempotencyHeaders(key) })).data);

/** Changes a customer. Sending the same twice changes nothing more, so it needs no key. */
export const patchCustomer = async (id: string, body: Body): Promise<SavedCustomer> => unwrapData<SavedCustomer>((await api.patch(`/customers/${id}`, body)).data);
