import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { BullRegistrar, WorkerHost } from '@nestjs/bullmq';
import { Queue, type Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { JobUsageContext } from './job-usage-context';
import { TenantUsageService } from './tenant-usage.service';
import { RequestContextStore } from '../context/request-context';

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
        instance.add = ((...args: Parameters<typeof instance.add>) => add(args[0], correlate(args[1]), args[2])) as typeof instance.add;
        instance.addBulk = ((jobs: Parameters<typeof instance.addBulk>[0]) => addBulk(jobs.map((job) => ({ ...job, data: correlate(job.data) })))) as typeof instance.addBulk;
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
        return JobUsageContext.run({ run: (companyId, work) => this.usage.trackOperation({ companyId, key: `bull:${job.queueName}:${job.id}`, category: 'job', jobType: job.queueName, correlationId, retry: job.attemptsMade > 0, terminalAttempt: job.attemptsMade + 1 >= (job.opts?.attempts ?? 1), queueWaitMs: Math.max(0, Date.now() - job.timestamp) }, work) }, () => original(job, token));
      };
      this.wrapped.add(instance);
    }
    this.registrar.register();
    this.registered = true;
  }
}
