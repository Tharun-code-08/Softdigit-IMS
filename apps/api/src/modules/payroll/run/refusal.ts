import { BadRequestException, ConflictException, type HttpException } from '@nestjs/common';
import { PayHidden } from '../../../common/auth/hidden-pay';
import { hrRefusal } from '../../../common/auth/hr-office.service';
import { refused } from '../../hr-setup/refusals';
import type { Refusal } from './other-runs';

/** The answer of the server for a refusal that was worked out without it. */
export function refusalOf({ status, code, field, text }: Refusal): HttpException {
  if (status === 400) return field ? refused(field, text) : new BadRequestException(text);
  if (status === 409) return new ConflictException({ message: text, code });
  return code === 'PAY_HIDDEN' ? new PayHidden(text) : hrRefusal('OWNER_ONLY', text);
}
