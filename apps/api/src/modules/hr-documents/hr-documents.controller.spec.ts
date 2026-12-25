import { type ExecutionContext, type INestApplication, Injectable, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { MAX_DOCUMENT_BYTES } from './document-file';
import { HrDocumentsController } from './hr-documents.controller';
import { HrDocumentsService } from './hr-documents.service';

const [ID, DOCUMENT, KEY] = ['7c0e6d2a-1111-4222-8333-944444444444', '7c0e6d2a-2222-4222-8333-944444444444', '7c0e6d2a-3333-4222-8333-944444444444'];
const PDF = Buffer.from('%PDF-1.4');
const signedIn: Record<string, unknown> = {};

/** Stands in for sign-in. */
@Injectable()
class SignInGuard {
  canActivate(context: ExecutionContext) {
    context.switchToHttp().getRequest().user = { id: 'u1', companyId: 'c1', role: 'OWNER', ...signedIn };
    return true;
  }
}

describe('the addresses of the documents over HTTP', () => {
  let app: INestApplication;
  const isEnabled = jest.fn();
  const documents = { list: jest.fn(), add: jest.fn(), change: jest.fn(), delete: jest.fn(), open: jest.fn() };
  const at = (method: 'get' | 'post' | 'patch', path = '', id = ID) => request(app.getHttpServer())[method](`/api/v1/employees/${id}/documents${path}`);
  /** As the page sends it: every field is text. */
  const add = (fields: Record<string, string> = {}, file: Buffer | null = PDF, id = ID) => {
    const sent = at('post', '', id);
    for (const [name, value] of Object.entries({ kind: 'CONTRACT', key: KEY, ...fields })) sent.field(name, value);
    return file ? sent.attach('file', file, { filename: 'Asha contract.exe', contentType: 'application/octet-stream' }) : sent;
  };
  const change = (body: object, document = DOCUMENT) => at('patch', `/${document}`).send(body);
  const remove = (body: object, document = DOCUMENT) => at('post', `/${document}/delete`).send(body);
  const open = (document = DOCUMENT) => at('post', `/${document}/open`);
  const refusal = async (sent: request.Test) => {
    const { error } = (await sent.expect(400)).body;
    expect(error.message).toMatch(/^[A-Z].*\.$/);
    return `${error.code} ${error.details?.field}`;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [HrDocumentsController],
      providers: [{ provide: FeatureFlagsService, useValue: { isEnabled } }, { provide: HrDocumentsService, useValue: documents }, { provide: APP_GUARD, useClass: SignInGuard }],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    // As in main.ts.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });

  beforeEach(() => {
    for (const key of Object.keys(signedIn)) delete signedIn[key];
    isEnabled.mockReset().mockResolvedValue(true);
    for (const mock of Object.values(documents)) mock.mockReset().mockResolvedValue({ id: DOCUMENT });
    documents.open.mockResolvedValue({ content: PDF, contentType: 'application/pdf', name: 'contract.pdf' });
  });

  afterAll(() => app.close());

  it('are closed while the company does not have the documents, before a file is read', async () => {
    isEnabled.mockResolvedValue(false);
    for (const sent of [at('get'), add({ kind: 'nonsense' }), change({}), remove({}), open()]) expect((await sent.expect(403)).body.error).toMatchObject({ code: 'NOT_SWITCHED_ON' });
    expect(isEnabled).toHaveBeenCalledWith('c1', 'hr-people');
  });

  it('with an API key or through support access the list is all there is: nothing is opened or changed', async () => {
    for (const kind of ['apiKeyId', 'supportSessionId']) {
      signedIn[kind] = 'x';
      await at('get').expect(200);
      for (const sent of [add(), change({ title: 'x' }), remove({ reason: 'x' }), open()]) await sent.expect(403);
      delete signedIn[kind];
    }
    for (const mock of [documents.add, documents.change, documents.delete, documents.open]) expect(mock).not.toHaveBeenCalled();
  });

  it('opening one needs a code typed in the last minutes', () => {
    const marks = (name: 'open' | 'list') => ['hrCode', 'requireStepUp'].filter((key) => Reflect.getMetadata(key, HrDocumentsController.prototype[name]));
    expect([marks('open'), marks('list')]).toEqual([['hrCode', 'requireStepUp'], []]);
  });

  it('take one file with its fields, which a form sends as text', async () => {
    await add({ title: '  Training   contract ', endsOn: '2027-01-15', aadhaarCovered: 'true' }).expect(200);
    expect(documents.add).toHaveBeenLastCalledWith(expect.objectContaining({ companyId: 'c1' }), ID, PDF, { kind: 'CONTRACT', key: KEY, title: 'Training contract', endsOn: '2027-01-15', aadhaarCovered: true });
    await add({ title: ' ', endsOn: '', aadhaarCovered: 'false' }).expect(200);
    expect(documents.add).toHaveBeenLastCalledWith(expect.anything(), ID, PDF, { kind: 'CONTRACT', key: KEY, title: null, endsOn: null, aadhaarCovered: false });
    // What is missing is said by the service, together with the rights of the person.
    await add({}, null).expect(200);
    await at('post').send({ kind: 'CONTRACT', key: KEY }).expect(200);
    expect(documents.add).toHaveBeenLastCalledWith(expect.anything(), ID, undefined, { kind: 'CONTRACT', key: KEY });
  });

  it('refuse a file over 5 MB, a second one, and one under another name', async () => {
    const full = Buffer.concat([PDF, Buffer.alloc(MAX_DOCUMENT_BYTES - PDF.length)]);
    await add({}, full).expect(200);
    const { error } = (await add({}, Buffer.concat([full, Buffer.from('1')])).expect(400)).body;
    expect(error).toMatchObject({ code: 'BAD_DOCUMENT', message: 'This file is larger than 5 MB. Choose a smaller one.', details: { field: 'file' } });
    await add().attach('file', PDF, 'second.pdf').expect(400);
    await add({}, null).attach('photo', PDF, 'other.pdf').expect(400);
    expect(documents.add).toHaveBeenCalledTimes(1);
  });

  it('name the field that is wrong or missing', async () => {
    for (const [field, value] of [['kind', 'MEDICAL'], ['kind', ''], ['key', 'x'], ['key', ''], ['title', 'x'.repeat(101)], ['endsOn', '2027-02-30'], ['endsOn', '15 January'], ['aadhaarCovered', 'yes'], ['pages', '2']]) {
      expect(await refusal(add({ [field]: value }))).toBe(`BAD_REQUEST ${field}`);
    }
    for (const [field, value] of [['title', 5], ['title', 'x'.repeat(101)], ['endsOn', '31-01-2027'], ['version', '1'], ['kind', 'OTHER']]) expect(await refusal(change({ [field]: value }))).toBe(`BAD_REQUEST ${field}`);
    for (const body of [{}, { reason: '  ' }, { reason: 5 }, { reason: 'x'.repeat(501) }]) expect(await refusal(remove(body))).toBe('BAD_REQUEST reason');
    for (const sent of [at('get', '', 'x'), add({}, PDF, 'x'), change({ title: 'x' }, 'x'), remove({ reason: 'x' }, 'x'), open('x')]) await sent.expect(400);
  });

  it('change and delete the one that was opened', async () => {
    await change({ title: null, version: 3 }).expect(200);
    expect(documents.change).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1' }), ID, DOCUMENT, { title: null, version: 3 });
    await remove({ reason: '  It belonged  to somebody else', version: 3 }).expect(200);
    expect(documents.delete).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1' }), ID, DOCUMENT, { reason: 'It belonged to somebody else', version: 3 });
  });

  it('send a file to be saved, never shown by the browser or kept by it', async () => {
    const { headers, body } = await open().buffer(true).parse((res, done) => { const parts: Buffer[] = []; res.on('data', (part) => parts.push(part)); res.on('end', () => done(null, Buffer.concat(parts))); }).expect(200);
    expect(headers).toMatchObject({ 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="contract.pdf"', 'cache-control': 'no-store' });
    expect(body).toEqual(PDF);
    await at('get', `/${DOCUMENT}/open`).expect(404);
  });

  it('declare what they take and answer, field by field', () => {
    const described = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const schemas = described.components!.schemas as Record<string, { properties: Record<string, object>; required?: string[] }>;
    expect(Object.keys(schemas.DocumentDto.properties).sort()).toEqual(['addedAt', 'addedBy', 'deleted', 'endsOn', 'id', 'kind', 'size', 'title', 'type', 'version']);
    expect(schemas.AddDocumentDto.required).toEqual(['kind', 'key']);
    expect(schemas.DeleteDocumentDto.required).toEqual(['reason']);
    const { get, post } = described.paths['/api/v1/employees/{employeeId}/documents'] as Record<string, { requestBody?: object; responses: Record<string, object> }>;
    expect(JSON.stringify(get.responses['200'])).toContain('DocumentsAnswerDto');
    expect(JSON.stringify(post.requestBody)).toMatch(/multipart\/form-data.*AddDocumentDto.*binary/);
  });
});
