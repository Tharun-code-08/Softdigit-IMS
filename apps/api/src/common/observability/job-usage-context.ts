import { AsyncLocalStorage } from 'node:async_hooks';

type JobMeter = { run<T>(companyId: string, work: () => Promise<T>): Promise<T> };
const storage = new AsyncLocalStorage<JobMeter>();
/** Set only by the server's WorkerHost instrumentation, not a job payload. */
export const JobUsageContext = {
  run: <T>(meter: JobMeter, work: () => Promise<T>) => storage.run(meter, work),
  get: () => storage.getStore(),
  exit: <T>(work: () => Promise<T>) => storage.exit(work),
};
