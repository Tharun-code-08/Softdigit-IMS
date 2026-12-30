import { ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

/** Why the face check does not go on. The HR app reads the code, people read the message. */
export const faceOff = () => new ForbiddenException({ code: 'FACE_OFF', message: 'The face check is not used for you now.' });
export const consentNeeded = () => new ConflictException({ code: 'FACE_CONSENT_NEEDED', message: 'Say first that you agree to the face check.' });
export const sessionNotFound = () => new NotFoundException({ code: 'FACE_SESSION_NOT_FOUND', message: 'This face check is over. Start a new one.' });
export const serviceAway = () => new ServiceUnavailableException({ code: 'FACE_SERVICE_AWAY', message: 'The face check does not work at the moment. Try it again later.' });
export const tooManyFaceChecks = (retryAfterSeconds: number) =>
  new HttpException({ code: 'TOO_MANY', message: 'Too many tries. Wait a little and try again.', details: { retryAfterSeconds } }, HttpStatus.TOO_MANY_REQUESTS);
