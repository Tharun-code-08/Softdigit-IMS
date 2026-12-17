import type { PrismaClient } from '@prisma/client';

/**
 * Company setting: the business template the company runs on (its key, e.g. "guest-house").
 * Set when a template is published during onboarding (or installed from the template gallery).
 */
export const BUSINESS_TEMPLATE_KEY = 'business.template';

/** The Guest house template: canteen menu at the till, parcel timings, optional walk-in name, blank-friendly import, kg/g and l/ml. */
export const GUEST_HOUSE_TEMPLATE = 'guest-house';

type SettingsReader = Pick<PrismaClient, 'companySetting'>;

export async function companyBusinessTemplate(prisma: SettingsReader, companyId: string | null | undefined): Promise<string | null> {
  if (!companyId) return null;
  const row = await prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: BUSINESS_TEMPLATE_KEY } }, select: { value: true } });
  return row?.value.trim() || null;
}

/** Whether the company runs on the Guest house template. Everyone else keeps the standard behaviour. */
export async function companyIsGuestHouse(prisma: SettingsReader, companyId: string | null | undefined): Promise<boolean> {
  return (await companyBusinessTemplate(prisma, companyId)) === GUEST_HOUSE_TEMPLATE;
}
