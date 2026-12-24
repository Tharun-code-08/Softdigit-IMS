import type { SetupLine } from './setup-types';

/*
  Made-up answers. The server works the list out from what is entered when somebody asks: nothing is ticked by hand, and
  nothing is stored. A group is in the answer only when its part is switched on for the company.
*/
const line = (key: string, state: SetupLine['state'], count: number, text: string, to: string): Omit<SetupLine, 'group'> => ({ key, state, count, text, to });

const PEOPLE = [
  line('employees', 'DONE', 14, '14 people work here.', '/hr/employees'),
  line('joiningDay', 'DONE', 0, 'Everybody has one.', '/hr/employees'),
  line('lastDay', 'MISSING', 1, 'Mohammed Irfan has a last day in the past, but is still marked as working.', '/hr/employees'),
  line('birthDate', 'MISSING', 2, '2 people have no date of birth.', '/hr/employees'),
  line('registerFacts', 'LOOK', 5, '5 people have no legal group or no father’s or husband’s name.', '/hr/employees'),
  line('mobileNumbers', 'LOOK', 1, '1 person has no mobile number and cannot use the phone app.', '/hr/employees'),
  line('managers', 'LOOK', 1, '1 person has no manager. HR decides about their requests.', '/hr/employees'),
  line('managersInApp', 'DONE', 0, 'Every manager has joined.', '/hr/employees'),
  line('contactPerson', 'DONE', 0, 'Suganya Natarajan gets the notices.', '/hr/settings'),
  line('privacyNotice', 'LOOK', 3, '3 people have not read it yet.', '/hr/settings'),
  line('fullAadhaar', 'DONE', 0, 'None is saved.', '/hr/employees'),
  line('leaverLogins', 'LOOK', 1, '1 person has left, and their paid login is still open.', '/hr/employees'),
];
const ATTENDANCE = [
  line('shopLocations', 'MISSING', 1, 'T. Nagar shop has no location.', '/hr/roster/shops'),
  line('shifts', 'DONE', 3, '3 shifts.', '/hr/roster/shifts'),
  line('usualShift', 'DONE', 0, 'Everybody has one.', '/hr/roster'),
  line('holidays', 'LOOK', 2, 'Next year has fewer than 4 national and 5 festival holidays in 2 shops.', '/hr/roster/holidays'),
  line('firstDay', 'LOOK', 1, 'T. Nagar shop has none yet.', '/hr/roster/shops'),
];

export type SetupSituation = 'default' | 'people-only' | 'done';
let situation: SetupSituation = 'default';
export const resetSetup = (name: SetupSituation = 'default') => { situation = name; };

export function setupList(): SetupLine[] {
  const people = PEOPLE.map((entry): SetupLine => ({ ...entry, group: 'PEOPLE' }));
  if (situation === 'people-only') return people;
  const lines = [...people, ...ATTENDANCE.map((entry): SetupLine => ({ ...entry, group: 'ATTENDANCE' }))];
  return situation === 'done' ? lines.map((entry) => ({ ...entry, state: 'DONE', count: 0, text: 'Nothing is missing.' })) : lines;
}
