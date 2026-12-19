import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { SecretVaultModule } from '../../secret-vault/secret-vault.module';
import { GstPortalService } from './gst-portal.service';
import { GspProviderRegistry } from './gsp-providers';
import { AdaequareProvider } from './adaequare.provider';
import { MastersIndiaProvider } from './masters-india.provider';
import { MockGstPortalProvider } from './mock-gst-portal.provider';

/**
 * The GST portal providers and the per-GSTIN sign-in (credentials in the vault, cached sessions, the call log), with no
 * dependencies on documents, so accounting (e-invoices) and e-way bills can both use it.
 */
@Module({
  imports: [AuditModule, SecretVaultModule],
  providers: [MockGstPortalProvider, MastersIndiaProvider, AdaequareProvider, GspProviderRegistry, GstPortalService],
  exports: [GspProviderRegistry, GstPortalService],
})
export class GspModule {}
