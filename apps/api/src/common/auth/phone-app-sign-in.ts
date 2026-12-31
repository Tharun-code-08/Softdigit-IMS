import type { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import { HR_APP_CLIENT } from './app-session';

/**
 * Whether this is a sign-in of the phone app. A sign-in of the HR app names a device too, and keeps its own rules, so
 * the two are told apart by what the sign-in was opened as, not by what the request says of itself.
 */
export async function isPhoneAppSignIn(prisma: Pick<PrismaService, 'session'>, user: { appDeviceId?: string; sessionId?: string }): Promise<boolean> {
  if (!user.appDeviceId) return false;
  const id = user.sessionId;
  if (!id) return true;
  const session = await TenantContext.runWithSystemAccess(() => prisma.session.findUnique({ where: { id }, select: { client: true } }));
  return session?.client !== HR_APP_CLIENT;
}
