import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { BullRegistrar, WorkerHost } from '@nestjs/bullmq';
import { Queue, type Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { JobUsageContext } from './job-usage-context';
import { TenantUsageService } from './tenant-usage.service';
import { RequestContextStore } from '../context/request-context';
import { TenantContext } from '../tenant/tenant-context';

@Injectable()
export class WorkerInstrumentation implements OnApplicationBootstrap {
  private readonly wrapped = new WeakSet<WorkerHost>();
  private readonly queues = new WeakSet<Queue>();
  private registered = false;
  constructor(private readonly discovery: DiscoveryService, private readonly usage: TenantUsageService, private readonly registrar: BullRegistrar) {}
  onApplicationBootstrap() {
    if (this.registered) return;
    for (const provider of this.discovery.getProviders()) {
      const instance = provider.instance as unknown;
      if (instance instanceof Queue && !this.queues.has(instance)) {
        const correlate = <T,>(data: T): T => {
          const correlationId = RequestContextStore.getRequestId();
          return correlationId && data && Object.prototype.toString.call(data) === '[object Object]' ? { ...data, correlationId } : data;
        };
        const add = instance.add.bind(instance); const addBulk = instance.addBulk.bind(instance);
        instance.add = (async (...args: Parameters<typeof instance.add>) => {
          const tenant = TenantContext.get();
          if (!tenant?.companyId || tenant.systemAccess) return add(args[0], correlate(args[1]), args[2]);
          const companyId = tenant.companyId; const jobId = args[2]?.jobId ?? randomUUID();
          const correlationId = RequestContextStore.getRequestId() ?? randomUUID();
          const operationKey = await this.usage.queuedOperation({ companyId, key: `bull:${instance.name}:${jobId}`, queueName: instance.name, jobId, jobType: instance.name, correlationId });
          try { return await add(args[0], { ...correlate(args[1]), correlationId }, { ...args[2], jobId }); }
          catch (error) { await this.usage.cancelQueuedOperation(companyId, operationKey); throw error; }
        }) as typeof instance.add;
        instance.addBulk = (async (jobs: Parameters<typeof instance.addBulk>[0]) => {
          const tenant = TenantContext.get();
          if (!tenant?.companyId || tenant.systemAccess) return addBulk(jobs.map((job) => ({ ...job, data: correlate(job.data) })));
          const companyId = tenant.companyId; const correlationId = RequestContextStore.getRequestId() ?? randomUUID();
          const keys: string[] = [];
          try {
            const prepared = [];
            for (const job of jobs) {
              const jobId = job.opts?.jobId ?? randomUUID();
              keys.push(await this.usage.queuedOperation({ companyId, key: `bull:${instance.name}:${jobId}`, queueName: instance.name, jobId, jobType: instance.name, correlationId }));
              prepared.push({ ...job, data: { ...correlate(job.data), correlationId }, opts: { ...job.opts, jobId } });
            }
            return await addBulk(prepared);
          } catch (error) { for (const key of keys) await this.usage.cancelQueuedOperation(companyId, key); throw error; }
        }) as typeof instance.addBulk;
        this.queues.add(instance);
      }
      if (!(instance instanceof WorkerHost) || this.wrapped.has(instance)) continue;
      const original = instance.process.bind(instance);
      instance.process = async (job: Job, token?: string) => {
        // Maintenance ticks have no tenant and are not charged to an arbitrary one.
        const data = job?.data as Record<string, unknown> | undefined;
        if (!job?.id || !data || typeof data !== 'object') return original(job, token);
        const candidate = data.correlationId;
        const correlationId = typeof candidate === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate) ? candidate : randomUUID();
        if (candidate !== correlationId) await job.updateData({ ...data, correlationId });
        return JobUsageContext.run({ run: (companyId, work) => this.usage.trackOperation({ companyId, key: `bull:${job.queueName}:${job.id}`, category: 'job', jobType: job.queueName, queueName: job.queueName, jobId: job.id, queuedAt: new Date(job.timestamp), correlationId, retry: job.attemptsMade > 0, terminalAttempt: job.attemptsMade + 1 >= (job.opts?.attempts ?? 1), queueWaitMs: Math.max(0, Date.now() - job.timestamp) }, work) }, () => original(job, token));
      };
      this.wrapped.add(instance);
    }
    this.registrar.register();
    this.registered = true;
  }
}
