import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { ConversationService } from './conversation.service';

const RECOVERY_SWEEP_MS = 60_000;

/**
 * Crash recovery sweeper (PR-8): re-drives inbound WhatsApp turns whose
 * PROCESSING lease expired — a crash between claiming a message and queuing
 * its reply. Runs every minute on an unref'd timer (codebase convention, no
 * @nestjs/schedule), idempotent and cluster-safe: the lease is CAS-claimed,
 * an already-queued reply reconciles without a re-run, and approvals remain
 * guarded by their atomic task transitions even if a decision replays.
 */
@Injectable()
export class InboundRecoveryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InboundRecoveryService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly conversations: ConversationService) {}

  onModuleInit() {
    // Timers run outside any request, across every tenant: system access is explicit (#239).
    this.timer = setInterval(
      () => void TenantContext.runWithSystemAccess(() => this.sweep()),
      RECOVERY_SWEEP_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async sweep() {
    try {
      const recovered = await this.conversations.recoverStaleInbound();
      const reconciled = await this.conversations.reconcileAbandonedSending();
      const total = recovered + reconciled;
      if (total > 0) this.logger.log(`Recovered ${recovered} inbound and reconciled ${reconciled} abandoned send(s)`);
    } catch (err) {
      this.logger.warn(`Inbound recovery sweep failed: ${(err as Error).message}`);
    }
  }
}
