import { Body, Controller, Get, INestApplication, Post, UseInterceptors } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import request from 'supertest';
import { CustomFieldsInterceptor } from './custom-fields.interceptor';
import { CustomFieldsWrite } from './custom-field-values';
import { RequiresModule } from './requires-module.decorator';
import { ConfigResolverService } from './config-resolver.service';
import { PrismaService } from '../../prisma/prisma.service';

@Controller('records')
@RequiresModule('products')
@UseInterceptors(CustomFieldsInterceptor)
class RecordsController {
  @Post()
  @CustomFieldsWrite('create')
  create(@Body() body: Record<string, unknown>) { return { id: 'record', ...body }; }

  @Get()
  list() { return { items: [{ id: 'record', customFields: { grade: 2, secret: 'restricted' } }] }; }
}

// Real HTTP requests through the production interceptor, with published config
// and persistence supplied as test doubles. Database/RLS coverage lives in e2e.
describe('custom fields HTTP enforcement', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const common = { required: false, searchable: false, readRoles: [], writeRoles: [], sortOrder: 0 };
    const module = await Test.createTestingModule({
      controllers: [RecordsController],
      providers: [Reflector, CustomFieldsInterceptor,
        { provide: PrismaService, useValue: {} },
        { provide: ConfigResolverService, useValue: { resolve: async () => ({ version: 7, customFields: { products: [
          { ...common, fieldKey: 'grade', label: 'Grade', fieldType: 'number', validation: { min: 1, max: 5 } },
          { ...common, fieldKey: 'secret', label: 'Secret', fieldType: 'text', readRoles: ['OWNER'], writeRoles: ['OWNER'] },
        ] } }) } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use((req: { user?: unknown }, _res: unknown, next: () => void) => {
      req.user = { companyId: 'tenant', shopId: 'shop', role: 'SALES' };
      next();
    });
    await app.init();
  });
  afterAll(async () => { await app?.close(); });

  it.each([{ unknown: 'x' }, { grade: '2' }, { grade: 9 }, { secret: 'guess' }])('rejects invalid or unauthorized direct writes with 422: %j', async (customFields) => {
    await request(app.getHttpServer()).post('/records').send({ customFields }).expect(422);
  });

  it('accepts a valid published value', async () => {
    const response = await request(app.getHttpServer()).post('/records').send({ customFields: { grade: 2 } }).expect(201);
    expect(response.body.customFields).toEqual({ grade: 2 });
  });

  it.each(['6', '8', 'invalid'])('rejects pending operations from a different configuration version: %s', async (version) => {
    await request(app.getHttpServer()).post('/records').set('x-mobile-config-version', version).send({ customFields: { grade: 2 } }).expect(409);
  });

  it('accepts an operation reviewed against the current configuration', async () => {
    await request(app.getHttpServer()).post('/records').set('x-mobile-config-version', '7').send({ customFields: { grade: 2 } }).expect(201);
  });

  it('removes restricted fields from list responses', async () => {
    const response = await request(app.getHttpServer()).get('/records').expect(200);
    expect(response.body.items[0].customFields).toEqual({ grade: 2 });
    expect(JSON.stringify(response.body)).not.toContain('restricted');
  });
});
