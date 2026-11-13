import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { AuditModule } from '../audit/audit.module';
import { ExtensionAuditService } from './extension-audit.service';
import { ExtensionContextService } from './extension-context.service';
import { ExtensionLifecycleService } from './extension-lifecycle.service';
import { ExtensionRuntimeController } from './extension-runtime.controller';
import { ExtensionRuntimeService } from './extension-runtime.service';
import { ExtensionsController } from './extensions.controller';

/** Declarative tenant extensions (#196). */
@Module({
  imports: [TenantConfigModule, AuditModule],
  controllers: [ExtensionsController, ExtensionRuntimeController],
  providers: [ExtensionContextService, ExtensionAuditService, ExtensionLifecycleService, ExtensionRuntimeService],
  exports: [ExtensionRuntimeService],
})
export class ExtensionsModule {}
