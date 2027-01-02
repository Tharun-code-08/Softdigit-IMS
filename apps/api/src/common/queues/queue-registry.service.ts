import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { Queue } from 'bullmq';

export type RetryPolicy = { retry: boolean; why: string };

/**
 * Queues whose failed jobs a platform admin may run again (Control Center release 7). A queue is
 * listed only after reading its processor: running a job twice must not send a message twice,
 * charge twice, post a ledger entry twice or call a provider twice. Everything else is refused, and
 * the task is started again from its own page, where the product's own checks apply.
 */
export const RETRY_POLICY: Readonly<Record<string, RetryPolicy>> = {
  exports: { retry: true, why: 'Builds a file from current data. Nothing leaves the system, so running it again only replaces the file.' },
  'data-imports': { retry: true, why: 'Each step re-checks the import status under a lock before doing anything, so a repeat does nothing twice.' },
  'platform-checks': { retry: true, why: 'Health checks and revenue milestones. Their notifications are deduplicated.' },
  'support-sweep': { retry: true, why: 'Sweeps conversations by their state; a second run finds nothing new to change.' },
  'hr-punch-cleanup': { retry: true, why: 'Deletes photos and map points of check-ins older than 6 months. A second run finds only what is left.' },
  'crm-inbox': { retry: true, why: 'Works through saved WhatsApp messages. Each is kept once by its Meta id, so a second run adds nothing.' },
  'crm-automations': { retry: true, why: 'Turns new history into automation runs and carries them on. A run is one per source and a message is written before it is sent, so a second run sends nothing twice.' },
  'crm-bin': { retry: true, why: 'Removes leads and deals that were in the Bin for 30 days and old places of visits, and counts points of sales. Each is done once, so a second run finds only what is left.' },
  'crm-deal-quotations': { retry: true, why: 'Writes news of a quotation into its deal. Each piece of news has a key, so a second run writes nothing twice.' },
  'crm-follow-ups': { retry: true, why: 'Reminds of follow-ups that are due. Each is marked with its reminder, so a second run sends nothing twice.' },
  'crm-report-sends': { retry: false, why: 'Emails reports that are due: the next run, five minutes later, looks again.' },
  'crm-campaign-sends': { retry: false, why: 'Sends campaign messages a few at a time: the next run, a minute later, goes on where it stopped.' },
  'crm-marketplaces': { retry: false, why: 'Asks marketplaces for new enquiries, and each allows few calls: the next run, a minute later, goes on.' },
  'crm-care': { retry: false, why: 'Looks for customers to remind and writes to a few at a time: the next run, five minutes later, goes on.' },
  'hr-faces': { retry: false, why: 'Compares photos of check-ins that are left over, which asks a provider: the next run, ten minutes later, goes on.' },
  'hr-faces-clean-up': { retry: true, why: 'Deletes registered pictures of faces that nobody needs any more. A second run finds only what is left.' },
  'hr-document-cleanup': { retry: true, why: 'Deletes the files of deleted documents and of uploads that broke off. A second run finds only what is left.' },
  'hr-job-upkeep': { retry: true, why: 'Puts job lines and bank accounts whose day has come into the records of employees, and closes the logins of leavers. A second run finds nothing left.' },
  'hr-leave-credits': { retry: true, why: 'Writes the days of leave that are due. Each has a key, so a second run writes nothing twice.' },
  'hr-payslip-files': { retry: false, why: 'Makes the PDFs of payslips that have none yet: the next run, a minute later, goes on.' },
  'hr-request-upkeep': { retry: true, why: 'Notes on requests of staff that nobody has answered them, and gives them to somebody else. It sends nothing, and a second run finds nothing left.' },
  'hr-owner-alerts': { retry: false, why: 'Tells the Owner of changes to staff, pay and bank details every minute: the next run picks up whatever is still open.' },
  'hr-push': { retry: false, why: 'Tells phones with the HR app of new notices: the next run, a minute later, looks again.' },
  'hr-messages': { retry: false, why: 'Tells HR and the Owner what waits in Approvals: the next run, a minute later, looks again.' },
  notifications: { retry: false, why: 'Sends email or in-app messages: a repeat can reach people twice.' },
  'agent-notifications': { retry: false, why: 'Sends messages: a repeat can reach people twice.' },
  'notification-dispatch': { retry: false, why: 'Sends messages: a repeat can reach people twice.' },
  'document-email': { retry: false, why: 'Sends documents by email: use Resend on the document instead.' },
  'platform-mail': { retry: false, why: 'Sends the platform own notices and alerts, and already retries itself five times: a repeat can reach people twice.' },
  'sender-domain-check': { retry: false, why: 'Asks the mail provider whether a domain\'s DKIM records are in place, on a schedule: the next run picks up anything missed, and the owner can check from Settings.' },
  'marketing-mail': { retry: false, why: 'Sends campaign emails, one job per recipient: a repeat can reach a person twice. Resume the campaign from its page instead.' },
  push: { retry: false, why: 'Sends push notifications: a repeat can reach people twice.' },
  whatsapp: { retry: false, why: 'Sends WhatsApp messages and calls the AI provider: a repeat can answer twice.' },
  'ai-reading': { retry: false, why: 'Reads papers and photos with a paid AI model and tells the person: they send it again from the chat.' },
  'whatsapp-intake': { retry: false, why: 'Replies on WhatsApp and calls the AI provider: retry a document from the WhatsApp Inbox instead (applying carries on from its last step).' },
  'webhook-delivery': { retry: false, why: "Calls the tenant's webhook: their system may act on it twice." },
  einvoice: { retry: false, why: 'Calls the government e-invoice service: a repeat can register a document twice.' },
  backups: { retry: false, why: 'Start a new backup from the tenant backup page instead, so its checks apply.' },
  'dunning-sweep': { retry: false, why: 'Sends payment reminders: a repeat can remind people twice.' },
  'payment-reminders': { retry: false, why: 'Sends payment reminders: a repeat can remind people twice.' },
  'recurring-journals': { retry: false, why: 'Posts ledger entries: a repeat can post twice.' },
  'asset-depreciation': { retry: false, why: 'Posts ledger entries: a repeat can post twice.' },
  'deferred-recognition': { retry: false, why: 'Posts ledger entries: a repeat can post twice.' },
  'customer-subscriptions': { retry: false, why: 'Raises invoices: a repeat can bill twice.' },
  'subscription-lifecycle': { retry: false, why: 'Changes subscriptions and sends notices: a repeat can act twice.' },
};

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  retry: false,
  why: 'Not yet checked as safe to run twice. Start the task again from its own page, or let its next scheduled run pick it up.',
};

export function retryPolicyFor(queue: string): RetryPolicy {
  return Object.prototype.hasOwnProperty.call(RETRY_POLICY, queue) ? RETRY_POLICY[queue] : DEFAULT_RETRY_POLICY;
}

/**
 * Every BullMQ queue registered in this app, found once at start-up (as WorkerInstrumentation
 * does), so platform operations see all of them rather than a hand-kept list.
 */
@Injectable()
export class QueueRegistryService implements OnApplicationBootstrap {
  private readonly queues = new Map<string, Queue>();

  constructor(private readonly discovery: DiscoveryService) {}

  onApplicationBootstrap() {
    for (const provider of this.discovery.getProviders()) {
      const instance = provider.instance as unknown;
      if (instance instanceof Queue && !this.queues.has(instance.name)) this.queues.set(instance.name, instance);
    }
  }

  /** Adds a queue created outside Nest's registry (tests, legacy services). */
  register(queue: Queue) {
    if (!this.queues.has(queue.name)) this.queues.set(queue.name, queue);
  }

  names(): string[] {
    return [...this.queues.keys()].sort();
  }

  get(name: string): Queue | undefined {
    return this.queues.get(name);
  }
}
