import { ConflictException } from '@nestjs/common';
import type { Wrong } from './leave-rules';

export const startIsClosed = () => new ConflictException({ code: 'LEAVE_HAS_BALANCES', message: 'There are balances already, so this cannot change any more.' });
/** Of a setting: with this value a type would be given in another way from inside a leave year on. */
export const switchInsideAYear = ({ code, message }: Wrong) => new ConflictException({ code, message, details: { field: 'value' } });
