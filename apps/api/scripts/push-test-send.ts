/**
 * Sends one test push to every phone where a person is signed in to the phone app (mobile roadmap
 * A12), through Expo's push service. Run it after uploading the Firebase (FCM) key to the app's
 * Expo project, before switching PUSH_PROVIDER=expo on, to see that a push really arrives.
 *
 *   npm run push:test-send --workspace=api -- person@example.com
 *
 * It sends whether or not PUSH_PROVIDER is set, and ignores the person's notification settings.
 */
import 'reflect-metadata';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { config as loadEnv } from 'dotenv';
import { join } from 'path';
import { ExpoPushClient } from '../src/modules/notifications/push/expo-push.client';
import { livePhones } from '../src/modules/notifications/push/push.service';

async function main() {
  // Like prisma.config.ts: apps/api/.env, with variables already set taking precedence.
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const email = (process.argv[2] ?? '').trim().toLowerCase();
  if (!email.includes('@')) throw new Error('Give the email of the person to send to, e.g. person@example.com');
  // Looks the person up across workspaces, so the session opts out of tenant RLS, as the seed does.
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, options: '-c app.allow_unscoped_access=true' }),
  });
  try {
    const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } });
    if (!user) throw new Error('No account uses that email.');
    const phones = (await livePhones(prisma, [user.id])).get(user.id) ?? [];
    if (!phones.length) throw new Error('That person has no phone signed in to the phone app with notifications allowed.');
    const client = new ExpoPushClient({ url: process.env.EXPO_PUSH_URL?.trim() || undefined, accessToken: process.env.EXPO_ACCESS_TOKEN?.trim() || undefined });
    const results = await client.send(phones.map(({ token: to }) => ({ to, title: 'Test push', body: 'Pushes from SoftdigitIMS reach this phone.', data: { test: '1' }, sound: 'default' as const, priority: 'high' as const })));
    for (const [i, r] of results.entries()) console.log(`Phone ${i + 1}${phones[i].showsHr ? ', which also gets what HR is told' : ''}: ${r.ok ? 'accepted by Expo' : `refused (${r.error})`}`);
    console.log('Expo accepting a push means it passed it on; if nothing arrives, check the FCM key in the Expo project.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
