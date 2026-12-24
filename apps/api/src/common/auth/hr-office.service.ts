import { ForbiddenException, Injectable } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { FeatureFlagsService } from '../workflow-engine/ops/feature-flags.service';

/** Why HR refuses a step, as `error.code`. The website chooses its words and buttons by it. */
export type HrRefusal =
  | 'PEOPLE_READ_ONLY'
  | 'OWN_RECORD'
  | 'OWNER_ONLY'
  /** The HR pages are closed to this sign-in (hr-door.service.ts). */
  | 'HR_WEBSITE_ONLY'
  | 'HR_TWO_STEP_REQUIRED'
  | 'HR_SIGN_IN_AGAIN'
  | 'HR_NEEDS_EMAIL'
  | 'HR_NEEDS_OWN_PASSWORD'
  | 'HR_NEEDS_NEW_TWO_STEP'
  | 'HR_LOCKED'
  /** The pages are open, but this step needs a code typed in the last minutes. */
  | 'HR_CODE_REQUIRED';

export const hrRefusal = (code: HrRefusal, message: string) => new ForbiddenException({ message, code });

/** The person whose rights are asked for: the signed-in one, or somebody about to join. */
type Person = Pick<RequestUser, 'id' | 'companyId' | 'role' | 'isHr' | 'seesPay'>;

/** Who may do what in HR, for one person and one request. Nothing is refused here while the company has no HR role. */
export class HrRules {
  constructor(
    private readonly user: Person,
    readonly isOn: boolean,
  ) {}

  get isOwner(): boolean {
    return this.user.role === RoleName.OWNER;
  }

  /** Showing a one-time code and approving a phone let somebody in, so an Admin does neither, with the switch on or off. */
  get mayLetIn(): boolean {
    return this.isOwner || !!this.user.isHr;
  }

  /** By who the person is, not by "everybody but the Admin": a role can be given the right to change staff. */
  get mayChangePeople(): boolean {
    return !this.isOn || this.isOwner || !!this.user.isHr;
  }

  assertMayChangePeople(): void {
    if (!this.mayChangePeople) {
      throw hrRefusal('PEOPLE_READ_ONLY', 'Only the Owner and HR can change staff records.');
    }
  }

  /** Whether this is the person's own record, which only the Owner may change where it touches pay. */
  isOwn(employee: { userId: string | null }): boolean {
    return this.isOn && !this.isOwner && employee.userId === this.user.id;
  }

  assertNotOwn(employee: { userId: string | null }): void {
    if (this.isOwn(employee)) throw hrRefusal('OWN_RECORD', 'This is your own record. Only the Owner can change your pay, bank details, dates and login.');
  }

  get mayDoOwnerSteps(): boolean {
    return !this.isOn || this.isOwner;
  }

  assertOwnerStep(message: string): void {
    if (!this.mayDoOwnerSteps) throw hrRefusal('OWNER_ONLY', message);
  }
}

@Injectable()
export class HrOffice {
  constructor(private readonly flags: FeatureFlagsService) {}

  /** Whether the company has an HR role. For one person ask rulesFor: their marks count with the switch off too. */
  isOnIn(companyId: string): Promise<boolean> {
    return this.flags.isEnabled(companyId, 'hr-office');
  }

  /** Ask before a transaction starts: the switch is read outside it. */
  async rulesFor(user: Person): Promise<HrRules> {
    // Without a company there is no staff to protect, and the services refuse. Switching the company off must not loosen
    // anything for somebody who works for HR, or sees salaries by the Owner's yes.
    return new HrRules(user, !!user.isHr || !!user.seesPay || (!!user.companyId && (await this.isOnIn(user.companyId))));
  }
}
