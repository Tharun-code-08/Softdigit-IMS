import { SUPPORT_QUEUES, type SupportQueue } from '@/lib/support-api';

/** The queue named in the address; "attention" when it names none. */
export function queueFrom(params: URLSearchParams): SupportQueue {
  const queue = params.get('queue') ?? '';
  return (SUPPORT_QUEUES as readonly string[]).includes(queue) ? (queue as SupportQueue) : 'attention';
}

/** The address part for a queue. The default queue needs none. */
export const queueSearch = (queue: string) => new URLSearchParams(queue === 'attention' ? {} : { queue });
