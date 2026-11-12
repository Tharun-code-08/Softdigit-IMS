import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { ConfigAdminController, PLATFORM_CONFIG_RATE_LIMIT } from './config-admin.controller';
import { PlatformConfigCompatibilityController } from './platform-config-compatibility.controller';
import { PlatformCustomFieldsController } from './platform-custom-fields.controller';
import { PlatformCustomFieldsService } from './platform-custom-fields.service';
import { PlatformFeatureFlagsController } from './platform-feature-flags.controller';
import { PlatformPoliciesController } from './platform-policies.controller';
import { PlatformTemplatesController } from './platform-templates.controller';
import { PlatformWorkflowsController } from './platform-workflows.controller';

// @nestjs/throttler stores per-throttler options under these keys (suffix: throttler name).
const LIMIT_KEY = 'THROTTLER:LIMITglobal';
const TTL_KEY = 'THROTTLER:TTLglobal';

const PLATFORM_CONFIG_CONTROLLERS = [
  ConfigAdminController,
  PlatformConfigCompatibilityController,
  PlatformCustomFieldsController,
  PlatformFeatureFlagsController,
  PlatformPoliciesController,
  PlatformTemplatesController,
  PlatformWorkflowsController,
];

describe('platform config rate limits (#172)', () => {
  it.each(PLATFORM_CONFIG_CONTROLLERS.map((c) => [c.name, c] as const))(
    '%s is limited to PLATFORM_CONFIG_RATE_LIMIT per minute',
    (_name, controller) => {
      expect(Reflect.getMetadata(LIMIT_KEY, controller)).toBe(PLATFORM_CONFIG_RATE_LIMIT);
      expect(Reflect.getMetadata(TTL_KEY, controller)).toBe(60_000);
    },
  );

  describe('over HTTP, through the real ThrottlerGuard', () => {
    let app: INestApplication;
    const list = jest.fn().mockResolvedValue([]);

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        // App defaults (main throttler: 120/min); the controller's @Throttle must tighten it.
        imports: [ThrottlerModule.forRoot({ throttlers: [{ name: 'global', ttl: 60_000, limit: 120 }] })],
        controllers: [PlatformCustomFieldsController],
        providers: [
          { provide: APP_GUARD, useClass: ThrottlerGuard },
          { provide: PlatformCustomFieldsService, useValue: { list } },
        ],
      })
        .overrideGuard(PlatformAdminGuard)
        .useValue({ canActivate: () => true })
        .compile();
      app = moduleRef.createNestApplication();
      // Listen once: on a server that isn't listening, supertest opens a new
      // ephemeral listener for every request, which is slow for 61 of them.
      await app.listen(0, '127.0.0.1');
    });
    afterAll(async () => {
      await app?.close();
    });

    it('serves PLATFORM_CONFIG_RATE_LIMIT requests a minute, then answers 429', async () => {
      const path = '/platform/tenants/7a0a4d1e-6c43-4d6e-9a43-2f1d2c9b8e10/draft/custom-fields';
      const server = app.getHttpServer();
      for (let i = 0; i < PLATFORM_CONFIG_RATE_LIMIT; i++) {
        await request(server).get(path).expect(200);
      }
      const limited = await request(server).get(path);
      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after-global'] ?? limited.headers['retry-after']).toBeDefined();
      expect(list).toHaveBeenCalledTimes(PLATFORM_CONFIG_RATE_LIMIT);
    }, 30_000); // 61 sequential requests; jest's 5 s default is too tight when the suite runs in parallel
  });
});
