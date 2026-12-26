import type { HrRules } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { whyNotTheirs, type Decider } from './request-turn';

type Employee = { id: string; userId: string | null };

/** As who somebody decides about a request of this person, on the website and in the app. */
export const deciderOf = (user: RequestUser, rules: HrRules, employee: Employee): Decider => ({
  userId: user.id, isOwner: rules.isOwner, isOwn: rules.owns(employee),
  decidesForHr: rules.mayChangePeople && (rules.isOwner || !!user.isHr || holdsPermission(user.permissions ?? [], 'employee:write')),
});

/** Whether somebody with these rules, who may open the pages of HR, has to leave a request of this person to the Owner. */
export const isLeftToOwner = (rules: HrRules, employee: Employee, worksForHr: boolean): boolean =>
  whyNotTheirs({ waitsFor: { as: 'OWNER', userId: null }, path: 'HR_ONLY', person: { userId: employee.userId, isOwner: false, worksForHr } }, { userId: '', isOwner: rules.isOwner, decidesForHr: true, isOwn: rules.owns(employee) }) !== null;
