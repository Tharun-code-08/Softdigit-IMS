import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { refused } from '../hr-setup/refusals';
import type { RuleKey, RuleValues } from './company-rules';
import { possibleContacts } from './hr-contact';

/** The names of the logins that a setting or its lines mention. */
export type Names = Map<string, string>;
export const NO_LONGER_HERE = 'A former user';

type Form<V> = {
  /** The value that is kept, or a refusal that names the field. */
  check: (value: unknown, at: { prisma: PrismaService; companyId: string }) => V | Promise<V>;
  /** The value in words. */
  text: (value: V, names: Names) => string;
};

const NEW_PHONE: Record<RuleValues['NEW_PHONE'], string> = {
  FLAG: 'Flag its check-ins until HR approves the phone',
  ACCEPT: 'Approve it at once and sign the old phone out',
};

const FORGOTTEN_CHECK_OUT: Record<RuleValues['FORGOTTEN_CHECK_OUT'], string> = {
  CLOSE: 'The day ends with the shift, and HR confirms the time',
  LEAVE_OPEN: 'The day stays open until HR enters the time',
};

/** What each setting takes, and how its value reads. */
export const RULE_FORMS: { readonly [K in RuleKey]: Form<RuleValues[K]> } = {
  NEW_PHONE: {
    check: (value) => {
      if (value !== 'FLAG' && value !== 'ACCEPT') throw refused('value', 'Choose FLAG or ACCEPT.');
      return value;
    },
    text: (value) => NEW_PHONE[value],
  },
  HR_CONTACT: {
    check: async (value, { prisma, companyId }) => {
      if (value === null) return null;
      const contact = (await possibleContacts(prisma, companyId)).find(({ userId }) => userId === value);
      if (!contact) throw new BadRequestException({ message: 'Choose the Owner or somebody who works for HR.', code: 'CONTACT_NOT_VALID', details: { field: 'value' } });
      return contact.userId;
    },
    text: (value, names) => (value === null ? 'The Owner' : (names.get(value) ?? NO_LONGER_HERE)),
  },
  FORGOTTEN_CHECK_OUT: {
    check: (value) => {
      if (value !== 'CLOSE' && value !== 'LEAVE_OPEN') throw refused('value', 'Choose CLOSE or LEAVE_OPEN.');
      return value;
    },
    text: (value) => FORGOTTEN_CHECK_OUT[value],
  },
  CORRECTION_DAYS: {
    check: (value) => {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 31) throw refused('value', 'Enter a whole number from 1 to 31.');
      return value;
    },
    text: (value) => (value === 1 ? '1 day back' : `${value} days back`),
  },
  DAYS_FROM: {
    check: (value) => {
      if (value !== 'TYPED') throw refused('value', 'Choose TYPED.');
      return value;
    },
    text: (value) => (value === null ? 'Nobody has chosen yet' : 'HR types them'),
  },
};
