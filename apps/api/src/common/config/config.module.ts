import { Module } from '@nestjs/common';
import { CacheModule } from '../cache/cache.module';
import { ConfigDraftService } from './config-draft.service';
import { CustomFieldService } from './custom-field.service';
import { ConfigPublishService } from './config-publish.service';
import { ConfigResolverService } from './config-resolver.service';
import { ModuleAccessService } from './module-access.service';
import { ModuleRegistryService } from './module-registry.service';
import { UserPreferenceService } from './user-preference.service';
import { IndustryTemplateService } from './industry-template.service';
import { IndustryTemplateController } from './industry-template.controller';
import { FormStudioService } from './form-studio.service';
import { FormStudioController } from './form-studio.controller';

const providers = [
  ConfigResolverService,
  ConfigDraftService,
  CustomFieldService,
  ConfigPublishService,
  UserPreferenceService,
  ModuleRegistryService,
  ModuleAccessService,
  IndustryTemplateService,
  FormStudioService,
];

/** Tenant business config (spec §5). Named to avoid clashing with @nestjs/config's ConfigModule. */
@Module({
  imports: [CacheModule],
  controllers: [IndustryTemplateController, FormStudioController],
  providers,
  exports: providers,
})
export class TenantConfigModule {}
