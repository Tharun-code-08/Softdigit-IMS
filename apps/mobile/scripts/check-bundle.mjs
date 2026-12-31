// Bundles the Android app as a build does, without the network, so that an app that cannot be built
// fails the checks. Twice: with crash reporting off and on, since Metro is set up differently for each.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = '.expo-test-bundle';

for (const sentryDsn of ['', 'https://check@crash.invalid/1']) {
  console.log(`\nBundling for Android, crash reporting ${sentryDsn ? 'on' : 'off'}`);
  const result = spawnSync('npx', ['--no-install', 'expo', 'export', '--platform', 'android', '--output-dir', out, '--clear'], {
    cwd: app,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    // The same Metro setting as the build profiles (eas.json).
    env: { ...process.env, CI: '1', EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1', EXPO_NO_METRO_WORKSPACE_ROOT: '1', EXPO_PUBLIC_SENTRY_DSN: sentryDsn },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
rmSync(path.join(app, out), { recursive: true, force: true });
