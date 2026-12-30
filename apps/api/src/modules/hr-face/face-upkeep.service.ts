import { Injectable, Logger } from '@nestjs/common';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { hasLeft } from '../employees/leaving';
import { monthsDone, monthStart } from '../hr-setup/month-lock';
import { FacePictures } from './face-pictures.service';
import { FaceStates } from './face-state.service';
import { PunchFaces } from './punch-faces.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The check-in itself compares first. */
const FIRST_LOOK = 2 * MINUTE;
const GIVE_UP = 6 * HOUR;
const MOST_AT_ONCE = 200;
const MOST_FAILED = 3;

/** What is left over: photos that could not be compared, and pictures that have to go. Called with system access, which finds the companies. */
@Injectable()
export class FaceUpkeep {
  private readonly logger = new Logger(FaceUpkeep.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly states: FaceStates,
    private readonly pictures: FacePictures,
    private readonly punches: PunchFaces,
  ) {}

  /** Compares again what waits, and after some hours says that it could not be compared. */
  async compareAgain(now = new Date()): Promise<void> {
    const waiting = await this.prisma.hrFaceCheck.groupBy({ by: ['companyId'], where: { since: { lt: new Date(now.getTime() - FIRST_LOOK) } }, orderBy: { companyId: 'asc' } });
    for (const { companyId } of waiting) await this.inCompany(companyId, () => this.compareIn(companyId, now));
  }

  private async compareIn(companyId: string, now: Date): Promise<void> {
    if (!(await this.states.isOn(companyId))) {
      await this.prisma.hrFaceCheck.deleteMany({ where: { companyId } });
      return;
    }
    const checks = await this.prisma.hrFaceCheck.findMany({
      where: { companyId, since: { lt: new Date(now.getTime() - FIRST_LOOK) } }, orderBy: [{ since: 'asc' }, { punchId: 'asc' }], take: MOST_AT_ONCE,
      select: { since: true, punch: { select: { id: true, companyId: true, employeeId: true } } },
    });
    let failed = 0;
    for (const { since, punch } of checks) {
      // While Amazon is away the rest waits for the next time.
      if (failed < MOST_FAILED && (await this.punches.compareStored(punch))) continue;
      failed += 1;
      if (now.getTime() - since.getTime() >= GIVE_UP) await this.punches.settle(punch, 'NOT_CHECKED');
    }
  }

  /** Deletes pictures that were replaced or taken back, uploads that broke off, and those of people who left, once their last month is done. */
  async cleanUp(now = new Date()): Promise<void> {
    const companies = await this.prisma.hrFace.groupBy({ by: ['companyId'], orderBy: { companyId: 'asc' } });
    for (const { companyId } of companies) await this.inCompany(companyId, () => this.cleanIn(companyId, now));
  }

  private async cleanIn(companyId: string, now: Date): Promise<void> {
    const over = await this.prisma.hrFace.findMany({ where: { companyId, kept: false, registeredAt: { lt: new Date(now.getTime() - 24 * HOUR) } } });
    let removed = await this.pictures.removeAll(over);

    const today = await companyToday(this.prisma, companyId);
    const people = await this.prisma.employee.findMany({
      where: { companyId, faces: { some: { kept: true } }, OR: [{ exitDate: { lt: today } }, { status: 'EXITED' }, { isActive: false }] },
      select: { id: true, exitDate: true, status: true, isActive: true },
    });
    const { isDone } = await monthsDone(this.prisma, companyId, today);
    for (const { id: employeeId, exitDate, ...person } of people) {
      // Without a last day nobody knows which month it was, and there is none to wait for.
      if (exitDate ? exitDate >= today || !isDone(monthStart(exitDate)) : !hasLeft(person)) continue;
      removed += await this.pictures.removeAll(await this.pictures.drop(this.prisma, { companyId, employeeId }));
    }
    if (removed) this.logger.log(`Deleted ${removed} registered pictures`);
  }

  /** One company that fails does not stop the others. */
  private async inCompany(companyId: string, work: () => Promise<void>): Promise<void> {
    try {
      await runJobAsCompany('hr-faces', () => companyId, work, this.logger);
    } catch (error) {
      this.logger.error(`The face check of company ${companyId} was not looked after: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }
}
