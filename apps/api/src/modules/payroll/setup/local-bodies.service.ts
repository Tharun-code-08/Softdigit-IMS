import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { GST_STATES } from '../../../common/utils/gst-states';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { changedFields } from '../../employees/hr-history';
import { lawOn, loadLawValues, TAMIL_NADU } from '../../hr-settings/law-values';
import { byName } from '../../hr-setup-list/setup-facts';
import { who } from '../../hr-setup-list/setup-lines';
import { about } from '../../hr-setup/hr-setup-changes';
import { refused } from '../../hr-setup/refusals';
import { shopOn, workingPeriod } from '../../hr-setup/roster-day';
import { versionOn } from '../../hr-setup/shift-times';
import { formatDay, parseDay } from '../pay-lines';
import { FIRST_PAY_MONTH, monthStart, setupMonth } from '../pay-months';
import { changeSetup, type SetupWork } from './change-setup';
import { assertAmounts, bodyOf, halfYears, professionalTax, startAmounts } from './local-bodies';
import type { ConfirmLocalBodyDto, LocalBodiesDto, NewLocalBodyDto, ShopPlaceDto } from './pay-setup.dto';
import { loadSetupFacts } from './setup.loader';
import { shopsInUse } from './start-check';

type Tx = Prisma.TransactionClient;

/** The towns and villages that take professional tax, with the amounts that HR has confirmed, and which shop is in which. */
@Injectable()
export class LocalBodiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: RequestUser): Promise<LocalBodiesDto> {
    const companyId = requireCompanyId(user);
    const today = await companyToday(this.prisma, companyId);
    const facts = await loadSetupFacts(this.prisma, companyId, today);
    const { payroll, law, places, shops, people } = facts;
    // While there is no start, every month can still become the first one.
    const from = payroll?.firstMonth ? setupMonth(payroll.firstMonth, today) : monthStart(FIRST_PAY_MONTH);
    const needed = new Set(shopsInUse(facts, from).inUse.map(({ id }) => id));
    const homes = people.map((person) => {
      const works = workingPeriod(person, today, null);
      return works && shopOn(person, works.first);
    });
    const userIds = places.flatMap(({ rates }) => rates.map(({ confirmedById }) => confirmedById));
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } });
    return {
      version: payroll?.version ?? 0,
      upTo: professionalTax(law, 'TOWN', today)!.upTo,
      halfYears: halfYears(today).map(formatDay),
      places: [...places].sort(byName).map(({ id, name, kind, rates }) => ({
        id, name, kind, startAmounts: startAmounts(law, { kind, name }, today), cutMonths: professionalTax(law, kind, today)!.cutMonths,
        confirmed: rates.map(({ validFrom, amounts, document, documentDate, confirmedById, confirmedAt }) => ({
          from: formatDay(validFrom), amounts, document, documentDate: formatDay(documentDate),
          by: users.find((one) => one.id === confirmedById)?.name ?? 'A former user', at: confirmedAt.toISOString(),
        })),
      })),
      // One that is switched off can still keep a place from being removed, or be the default shop.
      shops: shops.filter(({ id, isActive, localBodyId }) => isActive || needed.has(id) || localBodyId || id === payroll?.defaultShopId).sort(byName).map(({ id, name, isActive, state, localBodyId }) => ({
        id, name, people: homes.filter((home) => home === id).length, isActive, state, localBodyId,
      })),
    };
  }

  async add(user: RequestUser, { version, ...dto }: NewLocalBodyDto): Promise<LocalBodiesDto> {
    const { kind, name } = bodyOf(dto);
    return this.change(user, version, async (tx, { companyId }) => {
      const others = await tx.hrLocalBody.findMany({ where: { companyId }, select: { name: true } });
      const same = others.find((other) => other.name.toLowerCase() === name.toLowerCase());
      if (same) throw new ConflictException({ message: `"${same.name}" is in the list already.`, code: 'NAME_TAKEN', details: { field: 'name' } });
      await tx.hrLocalBody.create({ data: { companyId, name, kind } });
      return { action: 'PAY_PLACE_ADDED', changes: [about('place', name), { field: 'kind', to: kind }] };
    });
  }

  async remove(user: RequestUser, id: string, version: number): Promise<LocalBodiesDto> {
    return this.change(user, version, async (tx, { companyId }) => {
      const { name, kind } = await placeOf(tx, companyId, id);
      const used = await tx.shop.findMany({ where: { companyId, hrRules: { localBodyId: id } }, select: { id: true, shopName: true } });
      if (used.length) {
        const shops = used.map((shop) => ({ id: shop.id, name: shop.shopName })).sort(byName);
        throw new ConflictException({ message: `${who(shops, 'is', 'are')} in ${name}. Choose another place for ${shops.length === 1 ? 'it' : 'them'} first.`, code: 'PLACE_IN_USE' });
      }
      await tx.hrLocalBody.delete({ where: { id } });
      return { action: 'PAY_PLACE_REMOVED', changes: [about('place', name), { field: 'kind', from: kind }] };
    });
  }

  /** The amounts hold from a half-year on, until others are confirmed. */
  async confirm(user: RequestUser, id: string, { from, amounts, document, documentDate, version }: ConfirmLocalBodyDto): Promise<LocalBodiesDto> {
    return this.change(user, version, async (tx, { companyId, today }) => {
      const { name, rates } = await placeOf(tx, companyId, id);
      const validFrom = parseDay(from);
      if (!halfYears(today).some((start) => start.getTime() === validFrom.getTime())) throw refused('from', 'Choose one of the half-years in the list.');
      assertAmounts(amounts, lawOn(await loadLawValues(tx), 'PT_LIMIT', TAMIL_NADU, validFrom)!.yearly);
      if (parseDay(documentDate) > today) throw refused('documentDate', 'Choose today or an earlier day.');

      const before = versionOn(rates, validFrom);
      const written = { amounts: amounts.join(', '), checkedAgainst: document, documentDate };
      const last = before && { amounts: before.amounts.join(', '), checkedAgainst: before.document, documentDate: formatDay(before.documentDate) };
      const isSame = before?.validFrom.getTime() === validFrom.getTime() && JSON.stringify(last) === JSON.stringify(written);
      if (isSame) return null;
      const row = { amounts, document, documentDate: parseDay(documentDate), confirmedById: user.id, confirmedAt: new Date() };
      await tx.hrLocalBodyRate.upsert({ where: { localBodyId_validFrom: { localBodyId: id, validFrom } }, create: { ...row, companyId, localBodyId: id, validFrom }, update: row });
      const fields = ['amounts', 'checkedAgainst', 'documentDate'] as const;
      return { action: 'PAY_PLACE_CONFIRMED', changes: [about('place', name), { field: 'from', to: from }, ...fields.map((field) => ({ field, from: last?.[field], to: written[field] }))] };
    });
  }

  /** Beside the check-in rules of the shop, which have a page of their own. Also of a shop that is switched off: the past half-year may need it. */
  async setShopPlace(user: RequestUser, shopId: string, { state, localBodyId, version }: ShopPlaceDto): Promise<LocalBodiesDto> {
    return this.change(user, version, async (tx, { companyId }) => {
      const shop = await tx.shop.findFirst({ where: { id: shopId, companyId }, select: { shopName: true, hrRules: { select: { state: true, localBody: { select: { name: true } } } } } });
      if (!shop) throw new NotFoundException('Shop not found.');
      if (!GST_STATES.some(({ abbr, legacy }) => abbr === state && !legacy)) throw refused('state', 'Choose a state.');
      if (state === TAMIL_NADU && !localBodyId) throw refused('localBodyId', 'Choose the town or village of the shop.');
      if (state !== TAMIL_NADU && localBodyId) throw refused('localBodyId', 'Only a shop in Tamil Nadu has a town or village here.');
      const place = localBodyId ? (await placeOf(tx, companyId, localBodyId)).name : null;

      const changes = changedFields<Record<'state' | 'place', string | null>>({ state: shop.hrRules?.state, place: shop.hrRules?.localBody?.name }, { state, place }, ['state', 'place']);
      if (!changes.length) return null;
      const row = { state, localBodyId };
      await tx.hrShopRules.upsert({ where: { shopId }, create: { ...row, shopId, companyId }, update: row });
      return { action: 'PAY_SHOP_PLACE_SET', changes: [about('shop', shop.shopName), ...changes] };
    });
  }

  private async change(user: RequestUser, version: number, work: SetupWork): Promise<LocalBodiesDto> {
    await changeSetup({ prisma: this.prisma, audit: this.audit }, user, version, work);
    return this.list(user);
  }
}

async function placeOf(tx: Tx, companyId: string, id: string) {
  const place = await tx.hrLocalBody.findFirst({ where: { id, companyId }, include: { rates: true } });
  if (!place) throw new NotFoundException('Place not found.');
  return place;
}
