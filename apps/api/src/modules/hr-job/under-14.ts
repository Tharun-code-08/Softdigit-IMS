/** Nobody works here before their 14th birthday. Without a birth date nobody is younger. */
export const isUnder14 = (dateOfBirth: Date | null, day: Date): boolean =>
  !!dateOfBirth && day.getTime() < Date.UTC(dateOfBirth.getUTCFullYear() + 14, dateOfBirth.getUTCMonth(), dateOfBirth.getUTCDate());
