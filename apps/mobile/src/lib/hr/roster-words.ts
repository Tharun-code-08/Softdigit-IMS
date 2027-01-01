/** The sentences of the pages of the roster: the website's features/hr/roster, which a test holds them to. */

/** The pages beside each other, by their address on the website. */
export const ROSTER_TABS = [
  { address: '/hr/roster', label: 'Roster' },
  { address: '/hr/roster/shifts', label: 'Shifts' },
  { address: '/hr/roster/holidays', label: 'Holidays' },
  { address: '/hr/roster/shops', label: 'Shops and check-in rules' },
] as const;
export type RosterTab = (typeof ROSTER_TABS)[number]['address'];

/** For somebody who can look and not add one. */
const LISTED_HERE = 'They are listed here once somebody adds one.';

export const ROSTER_WORDS = {
  about: 'Who works which shift.',
  onlyOwnerAndHr: 'Only the Owner and HR can change this.',
  nobodyHere: { title: 'Nobody works here in this week', message: 'Choose another week, or add employees first.' },
  everybodyHasShop: { title: 'Everybody has a shop', message: 'People without a shop are listed here.' },
  nobodyAtShop: { title: 'Nobody works at this shop', message: 'Choose another shop to see its roster.' },
} as const;

export const ASSIGN_WORDS = {
  title: 'Assign shifts',
  noShifts: 'There is no shift yet. Add one under Shifts first.',
  keepsBefore: 'Days before keep what they have.',
  daysOff: 'Weekly days off',
  overLimits: 'Over the legal limits. You can still save it.',
  reason: 'The first day is in the past, so days that are over change. The reason stands in the change history.',
  nothingChanged: 'Nothing was changed',
  leftOut: 'Nothing was changed for them, because they do not work here on these days.',
  takeBack: 'Take back this change?',
} as const;

export const SHIFT_WORDS = {
  about: 'Start and end times, in the company’s time zone.',
  none: 'No shifts yet',
  noneInUse: 'No shifts in use',
  addOne: 'Add a shift with its start and end times.',
  listedHere: LISTED_HERE,
  showArchived: 'Show archived shifts',
  forEveryShop: 'Used by every shop',
  editHours: 'To change the hours, use “Change the times”.',
  changeTimes: 'Change the times',
  keepsBefore: 'Days before keep the old times.',
  nextDay: 'Ends the next day.',
  grace: 'Minutes after the start that do not count as late.',
  midnight: { title: 'This shift crosses midnight', message: 'The whole shift counts on the date it starts.' },
} as const;

export const HOLIDAY_WORDS = {
  about: 'A holiday is not counted as leave and needs no check-in.',
  addThem: 'Add them before the year starts, so leave is counted correctly.',
  listedHere: LISTED_HERE,
  reason: 'The day is in the past, so the paid days change. The reason stands in the change history.',
  removeOver: 'It becomes a working day after all, so the paid days of that time change.',
  removeComing: 'It becomes a working day again. People on the roster will need to check in, and leave on this day will be counted.',
} as const;

export const SHOP_WORDS = {
  about: 'Where a check-in counts as “at the shop”, and what the server does when it is not.',
  none: { title: 'No shops yet', message: 'Every active shop of the company is listed here.' },
  edit: 'Edit the rules',
  where: 'Where the shop is',
  radius: 'Metres. Phone location can be off by 10 to 30 m, so a small radius flags honest staff.',
  outside: 'When someone checks in outside the radius',
  noLocation: 'When the phone cannot read a location',
  firstDay: 'First day of attendance',
  noFirstDay: 'Leave it empty while this shop has no attendance.',
} as const;
