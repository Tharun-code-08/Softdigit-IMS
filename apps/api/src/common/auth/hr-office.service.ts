import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { FeatureFlagsService, type WorkflowFeature } from '../workflow-engine/ops/feature-flags.service';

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
  | 'HR_NEEDS_OTHER_SIGN_IN'
  /** The pages are open, but this step needs a code typed in the last minutes. */
  | 'HR_CODE_REQUIRED';

/** Somebody with a login here is not invited to HR: the Owner gives them the role beside the one they have. */
export const alreadyMember = () => new ConflictException({ message: 'This person already has a login in the company. The Owner can give them the HR role instead.', code: 'ALREADY_MEMBER' });

/** Their role is changed on the Users page, which keeps the HR role; an ordinary invitation would end it. */
export const worksForHr = () => new ConflictException({ message: 'This person already works for HR in the company. The Owner can change their role in the list of users.', code: 'ALREADY_MEMBER' });

/** `field`: the page puts the sentence beside it. */
export const hrRefusal = (code: HrRefusal, message: string, field?: string) => new ForbiddenException({ message, code, ...(field && { details: { field } }) });

/** The person whose rights are asked for: the signed-in one, or somebody about to join. */
type Person = Pick<RequestUser, 'id' | 'companyId' | 'role' | 'isHr' | 'seesPay' | 'ownEmployeeId'>;

/** A staff record as the database gives it, never an id as somebody sent it; without `id` it does not exist yet. */
type OwnedRecord = { id: string | null; userId: string | null };

/**
 * By who the person is, with the switch on or off, whatever other rights somebody has. Only the Owner and HR see facts about a
 * person such as a disability, and the reasons for what is decided.
 */
export const isOwnerOrHr = ({ role, isHr }: Pick<RequestUser, 'role' | 'isHr'>): boolean => role === RoleName.OWNER || !!isHr;

/** Whether a record is somebody's own. The Owner's never counts as such: nobody else could change it. */
export const isOwnRecord = (user: Pick<Person, 'id' | 'role' | 'ownEmployeeId'>, { id, userId }: OwnedRecord): boolean =>
  user.role !== RoleName.OWNER && (userId === user.id || (!!id && id === user.ownEmployeeId));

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
    return isOwnerOrHr(this.user);
  }

  /** By who the person is, not by "everybody but the Admin": a role can be given the right to change staff. */
  get mayChangePeople(): boolean {
    return !this.isOn || isOwnerOrHr(this.user);
  }

  assertMayChangePeople(message = 'Only the Owner and HR can change staff records.'): void {
    if (!this.mayChangePeople) {
      throw hrRefusal('PEOPLE_READ_ONLY', message);
    }
  }

  /** Whether the record is that of whoever asks, also of an Owner. */
  is({ id, userId }: OwnedRecord): boolean {
    return userId === this.user.id || (!!id && id === this.user.ownEmployeeId);
  }

  /** Whether this is the person's own record, which only the Owner may change where it touches pay or the job. */
  isOwn(employee: OwnedRecord): boolean {
    return this.isOn && this.isTheirs(employee);
  }

  /** The same also while the company has no HR role: for what nobody but the Owner decides about themselves. */
  isTheirs(employee: OwnedRecord): boolean {
    return isOwnRecord(this.user, employee);
  }

  /** The same whether the company has an HR role or not: nobody decides about what they ask for themself. */
  owns(employee: OwnedRecord): boolean {
    return isOwnRecord(this.user, employee);
  }

  /** `withJob` where the job is refused too: a company with hr-people. */
  assertNotOwn(employee: OwnedRecord, { withJob = false } = {}): void {
    if (this.isOwn(employee)) throw hrRefusal('OWN_RECORD', `This is your own record. Only the Owner can change your ${withJob ? 'job, ' : ''}pay, bank details, ID numbers, dates and login.`);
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

  /** Whether the company has the newer parts of HR. What they refuse on addresses from before is refused only then. */
  hasPeoplePartsIn(companyId: string): Promise<boolean> {
    return this.has(companyId, 'hr-people');
  }

  /** Whether a part of HR is switched on for the company. */
  has(companyId: string, feature: WorkflowFeature): Promise<boolean> {
    return this.flags.isEnabled(companyId, feature);
  }

  /** Ask before a transaction starts: the switch is read outside it. */
  async rulesFor(user: Person): Promise<HrRules> {
    // Without a company there is no staff to protect, and the services refuse. Switching the company off must not loosen
    // anything for somebody who works for HR, or sees salaries by the Owner's yes.
    return new HrRules(user, !!user.isHr || !!user.seesPay || (!!user.companyId && (await this.isOnIn(user.companyId))));
  }
}
