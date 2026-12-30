import { Injectable, Logger } from '@nestjs/common';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { hasLeft } from '../employees/leaving';
import { isUnder18 } from '../attendance/check-in-rule';
import { monthsDone, monthStart } from '../hr-setup/month-lock';
import { FacePictures } from './face-pictures.service';
import { FaceStates } from './face-state.service';
import { PunchFaces } from './punch-faces.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The check-in itself compares first. */
const FIRST_LOOK = 2 * MINUTE;
const GIVE_UP = 6 * HOUR;
/** So often in a row without an answer, and the rest waits for the next run. */
const MOST_AWAY = 3;
/** A check-in can arrive 35 days after its tap. */
const MISSES_KEPT = 60 * 24 * HOUR;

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
    const run = { away: 0 };
    for (const { companyId } of waiting) {
      if (run.away >= MOST_AWAY) return;
      await this.inCompany(companyId, () => this.compareIn(companyId, now, run));
    }
  }

  /** None is given up without a try. */
  private async compareIn(companyId: string, now: Date, run: { away: number }): Promise<void> {
    if (!(await this.states.isOn(companyId))) {
      await this.prisma.hrFaceCheck.deleteMany({ where: { companyId } });
      return;
    }
    const checks = await this.prisma.hrFaceCheck.findMany({
      where: { companyId, since: { lt: new Date(now.getTime() - FIRST_LOOK) } }, orderBy: [{ since: 'asc' }, { punchId: 'asc' }],
      select: { since: true, punch: { select: { id: true, companyId: true, employeeId: true } } },
    });
    for (const { since, punch } of checks) {
      if (run.away >= MOST_AWAY) return;
      const tried = await this.punches.compareStored(punch);
      if (tried === 'AWAY') run.away += 1;
      if (tried === 'DONE') run.away = 0;
      if (tried === 'DONE' || now.getTime() - since.getTime() < GIVE_UP) continue;
      await this.punches.settle(punch, 'NOT_CHECKED').catch((error: unknown) => this.logger.warn(`A check-in was not settled: ${error instanceof Error ? error.name : 'unknown'}`));
    }
  }

  /** Deletes pictures that were replaced or taken back, uploads that broke off, and those of people who left, once their last month is done, or who are under 18. */
  async cleanUp(now = new Date()): Promise<void> {
    const [withPictures, withMisses] = await Promise.all([
      this.prisma.hrFace.groupBy({ by: ['companyId'], orderBy: { companyId: 'asc' } }),
      this.prisma.hrFaceMiss.groupBy({ by: ['companyId'], where: { day: { lt: new Date(now.getTime() - MISSES_KEPT) } }, orderBy: { companyId: 'asc' } }),
    ]);
    for (const companyId of new Set([...withPictures, ...withMisses].map((one) => one.companyId))) await this.inCompany(companyId, () => this.cleanIn(companyId, now));
  }

  private async cleanIn(companyId: string, now: Date): Promise<void> {
    await this.prisma.hrFaceMiss.deleteMany({ where: { companyId, day: { lt: new Date(now.getTime() - MISSES_KEPT) } } });
    const over = await this.prisma.hrFace.findMany({ where: { companyId, kept: false, registeredAt: { lt: new Date(now.getTime() - 24 * HOUR) } } });
    let removed = await this.pictures.removeAll(over);

    const today = await companyToday(this.prisma, companyId);
    // A little too many: isUnder18 says it to the day.
    const maybeUnder18 = { dateOfBirth: { gt: new Date(Date.UTC(today.getUTCFullYear() - 18, today.getUTCMonth(), today.getUTCDate() - 2)) } };
    const people = await this.prisma.employee.findMany({
      where: { companyId, faces: { some: { kept: true } }, OR: [{ exitDate: { lt: today } }, { status: 'EXITED' }, { isActive: false }, maybeUnder18] },
      select: { id: true, dateOfBirth: true, exitDate: true, status: true, isActive: true },
    });
    const { isDone } = await monthsDone(this.prisma, companyId, today);
    for (const { id: employeeId, dateOfBirth, exitDate, ...person } of people) {
      // Without a last day nobody knows which month it was, and there is none to wait for.
      const isOver = exitDate ? exitDate < today && isDone(monthStart(exitDate)) : hasLeft(person);
      if (!isOver && !isUnder18(dateOfBirth, today)) continue;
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
