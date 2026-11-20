import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { QueueConfig } from '../queue/queue.config';
import { redisConnectionOptions } from './redis-connection';

const config = (env: Record<string, string | number | undefined>) => ({ get: (key: string) => env[key] }) as unknown as ConfigService;

describe('redisConnectionOptions', () => {
  it('defaults to local Redis, database 0, no auth', () => {
    expect(redisConnectionOptions(config({}))).toEqual({ host: '127.0.0.1', port: 6379, db: 0, username: undefined, password: undefined });
  });

  it('reads REDIS_DB and the credentials, as strings or numbers', () => {
    expect(redisConnectionOptions(config({ REDIS_HOST: 'redis.internal', REDIS_PORT: '6380', REDIS_DB: '7', REDIS_USERNAME: 'app', REDIS_PASSWORD: ' p@ss ' }))).toEqual({
      host: 'redis.internal',
      port: 6380,
      db: 7,
      username: 'app',
      password: ' p@ss ',
    });
    expect(redisConnectionOptions(config({ REDIS_PORT: 6390, REDIS_DB: 3 }))).toMatchObject({ port: 6390, db: 3 });
  });

  it('treats empty values as unset', () => {
    expect(redisConnectionOptions(config({ REDIS_DB: '', REDIS_PASSWORD: '', REDIS_USERNAME: ' ' }))).toMatchObject({ db: 0, password: undefined, username: undefined });
  });

  it.each(['-1', '1.5', 'two'])('refuses REDIS_DB=%s', (value) => {
    expect(() => redisConnectionOptions(config({ REDIS_DB: value }))).toThrow(/REDIS_DB/);
  });

  it('QueueService queues get the same database and credentials', () => {
    const env = { REDIS_DB: '5', REDIS_PASSWORD: 'secret' };
    expect(new QueueConfig(config(env)).getRedisConnection()).toMatchObject(redisConnectionOptions(config(env)));
  });

  // The regression this guards: one client building its own host/port options and silently staying on db 0.
  it('every Redis and BullMQ connection in the app goes through it', () => {
    const src = join(__dirname, '..', '..');
    const read = (file: string) => readFileSync(join(src, file), 'utf8');
    expect(read('app.module.ts')).toMatch(/BullModule\.forRootAsync\([\s\S]*?connection: redisConnectionOptions\(config\)/);
    expect(read('common/cache/redis.provider.ts')).toMatch(/redisConnectionOptions\(config\)/);
    expect(read('common/queue/queue.config.ts')).toMatch(/redisConnectionOptions\(this\.config\)/);
    expect(read('modules/platform-notifications/platform-health.service.ts')).toMatch(/redisConnectionOptions\(this\.config\)/);
  });

  it('no other source file reads the Redis settings itself', () => {
    const src = join(__dirname, '..', '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith('.ts') && !name.endsWith('.spec.ts')) files.push(path);
      }
    };
    walk(src);
    const allowed = new Set(['common/cache/redis-connection.ts', 'config/env.validation.ts']);
    const offenders = files
      .map((file) => relative(src, file).replace(/\\/g, '/'))
      .filter((file) => !allowed.has(file) && /['"`]REDIS_(HOST|PORT|DB|PASSWORD|USERNAME)['"`]|env\.REDIS_(HOST|PORT|DB|PASSWORD|USERNAME)\b/.test(readFileSync(join(src, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
