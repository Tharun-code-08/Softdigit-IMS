import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { policyVocabulary } from '../../common/workflow-engine/policy/policy-vocabulary';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PLATFORM_CONFIG_RATE_LIMIT } from './config-admin.controller';
import { PlatformPoliciesService } from './platform-policies.service';

const uuid = new ParseUUIDPipe({ version: '4' });

/**
 * A tenant's policy rules (#170). Conditions and actions use only the policy
 * vocabulary (GET /platform/policy-vocabulary); anything else is 422. Feature
 * flags are at /platform/tenants/:companyId/features.
 */
@ApiTags('platform')
@Controller('platform/tenants')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: PLATFORM_CONFIG_RATE_LIMIT } })
export class PlatformPoliciesController {
  constructor(private readonly policies: PlatformPoliciesService) {}

  @Get(':companyId/policies')
  @ApiOperation({ summary: "A tenant's policy rules in evaluation order (lowest priority first; it wins a conflict)" })
  list(@Param('companyId', uuid) companyId: string) {
    return this.policies.list(companyId);
  }

  @Post(':companyId/policies')
  @ApiOperation({ summary: 'Create a rule; an unknown fact, comparator or action is 422' })
  create(@Param('companyId', uuid) companyId: string, @Body() body: unknown, @CurrentUser() actor: RequestUser) {
    return this.policies.create(companyId, body, actor);
  }

  // Declared before :id so "order" is not taken for an id.
  @Put(':companyId/policies/order')
  @ApiOperation({ summary: 'Set evaluation order: { ids } lists every rule once, first evaluated first' })
  reorder(@Param('companyId', uuid) companyId: string, @Body() body: unknown, @CurrentUser() actor: RequestUser) {
    return this.policies.reorder(companyId, body, actor);
  }

  @Put(':companyId/policies/:id')
  @ApiOperation({ summary: 'Update a rule; send only the fields to change' })
  update(
    @Param('companyId', uuid) companyId: string,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.policies.update(companyId, id, body, actor);
  }

  @Delete(':companyId/policies/:id')
  @ApiOperation({ summary: 'Delete a rule' })
  remove(@Param('companyId', uuid) companyId: string, @Param('id', uuid) id: string, @CurrentUser() actor: RequestUser) {
    return this.policies.remove(companyId, id, actor);
  }
}

/** The facts, comparators and actions a policy may use, for building an editor. */
@ApiTags('platform')
@Controller('platform/policy-vocabulary')
@UseGuards(PlatformAdminGuard)
export class PlatformPolicyVocabularyController {
  @Get()
  @ApiOperation({ summary: 'Facts per scope, comparators and actions the policy engine applies' })
  get() {
    return policyVocabulary();
  }
}
