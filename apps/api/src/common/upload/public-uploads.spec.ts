import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import express = require('express');
import request = require('supertest');
import { publicUploadsRouter, UPLOAD_URL_PREFIXES } from './public-uploads';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

describe('publicUploadsRouter', () => {
  let dir: string;
  let app: express.Express;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uploads-'));
    fs.mkdirSync(path.join(dir, 'avatars'));
    fs.writeFileSync(path.join(dir, 'avatars', 'me.png'), PNG);
    fs.mkdirSync(path.join(dir, 'tenant-1'));
    fs.writeFileSync(path.join(dir, 'tenant-1', 'import.csv'), 'secret');
    app = express();
    const uploads = publicUploadsRouter(dir);
    for (const prefix of UPLOAD_URL_PREFIXES) app.use(prefix, uploads);
  });

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it.each(['/uploads', '/api/v1/uploads'])('serves a profile photo under %s', async (prefix) => {
    const res = await request(app).get(`${prefix}/avatars/me.png`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it.each(['/uploads', '/api/v1/uploads'])('keeps private tenant files out of %s', async (prefix) => {
    expect((await request(app).get(`${prefix}/tenant-1/import.csv`)).status).toBe(404);
    expect((await request(app).get(`${prefix}/avatars/..%2ftenant-1%2fimport.csv`)).status).toBe(404);
  });
});
