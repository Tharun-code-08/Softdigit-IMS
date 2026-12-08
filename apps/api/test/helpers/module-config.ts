import type { INestApplication } from '@nestjs/common';
import { ConfigDraftService } from '../../src/common/config/config-draft.service';
import { ConfigPublishService } from '../../src/common/config/config-publish.service';
import type { ModuleKey } from '../../src/common/config/module-registry';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';
import type { WorkflowContext } from './workflow-fixture';

/**
 * Switches a module on or off for a fixture company, the way Setup → Configuration does: the
 * company-wide draft for the module is made (or changed, when it was switched before) and
 * published at once on top of whatever the company has published so far.
 */
export async function setModule(app: INestApplication, ctx: Pick<WorkflowContext, 'companyId' | 'user'>, moduleKey: ModuleKey, enabled: boolean): Promise<void> {
  const drafts = app.get(ConfigDraftService);
  const prisma = app.get(PrismaService);
  const { draft, published } = await TenantContext.runWithSystemAccess(async () => ({
    draft: await prisma.tenantModuleConfig.findFirst({ where: { companyId: ctx.companyId, moduleKey, shopId: null }, select: { id: true, revision: true } }),
    published: await prisma.configVersion.findFirst({ where: { companyId: ctx.companyId }, orderBy: { version: 'desc' }, select: { version: true } }),
  }));
  if (draft) await drafts.update({ companyId: ctx.companyId, id: draft.id, expectedRevision: draft.revision, enabled, actorId: ctx.user.id });
  else await drafts.create({ companyId: ctx.companyId, moduleKey, enabled, actorId: ctx.user.id });
  await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: published?.version ?? 0, actorId: ctx.user.id });
}
