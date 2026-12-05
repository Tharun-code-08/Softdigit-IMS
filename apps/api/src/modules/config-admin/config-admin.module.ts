import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { PlatformModule } from '../platform/platform.module';
import { ConfigAdminController } from './config-admin.controller';
import { ConfigAdminService } from './config-admin.service';
import { PlatformCustomFieldsController } from './platform-custom-fields.controller';
import { PlatformCustomFieldsService } from './platform-custom-fields.service';
import { PlatformFeatureFlagsController, PlatformFeatureRegistryController } from './platform-feature-flags.controller';
import { PlatformTemplatesController } from './platform-templates.controller';
import { PlatformWorkflowsController } from './platform-workflows.controller';
import { PlatformWorkflowsService } from './platform-workflows.service';
import { PlatformFeatureFlagsService } from './platform-feature-flags.service';
import { PlatformPoliciesController, PlatformPolicyVocabularyController } from './platform-policies.controller';
import { PlatformPoliciesService } from './platform-policies.service';
import { PlatformConfigCompatibilityController, PlatformConfigCompatibilityService } from './platform-config-compatibility.controller';

@Module({
  imports: [TenantConfigModule, PlatformModule, WorkflowEngineModule],
  controllers: [PlatformConfigCompatibilityController, ConfigAdminController, PlatformFeatureFlagsController, PlatformFeatureRegistryController, PlatformCustomFieldsController, PlatformWorkflowsController, PlatformPoliciesController, PlatformPolicyVocabularyController, PlatformTemplatesController],
  providers: [PlatformConfigCompatibilityService, ConfigAdminService, PlatformFeatureFlagsService, PlatformCustomFieldsService, PlatformWorkflowsService, PlatformPoliciesService],
})
export class ConfigAdminModule {}
