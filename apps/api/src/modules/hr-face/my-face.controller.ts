import { Body, Controller, Header, HttpCode, Param, ParseUUIDPipe, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PhotoUploadInterceptor } from '../attendance/photo-upload.interceptor';
import { MAX_PHOTO_BYTES } from '../attendance/punch-photo';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import type { PhoneSession } from './face-gateway';
import type { CheckResult } from './face-rules';
import type { MyFace } from './face-state.service';
import { FaceConsentDto, FaceMatchAnswerDto, FaceSessionAnswerDto, FaceSessionResultAnswerDto, MyFaceAnswerDto } from './my-face.dto';
import { MyFaceService, type SessionResult } from './my-face.service';

/** The face check in the HR app. How the person stands with it is in the start call of the app. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own face check, by the employee their login is linked to")
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE. FACE_OFF: the person is not asked.' })
@Controller('hr/me/face')
export class MyFaceController {
  constructor(private readonly faces: MyFaceService) {}

  @AllowStaff()
  @Post('consent')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: agree to the face check, or say no. A no is taken at any time' })
  @ApiBody({ type: FaceConsentDto })
  @ApiResponse({ status: 200, type: MyFaceAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Without it: not called from the HR app.' })
  consent(@CurrentUser() user: RequestUser, @Req() req: Request, @Body(new NamedFields(FaceConsentDto)) body: Checked<FaceConsentDto>): Promise<MyFace | null> {
    return this.faces.consent(user, req.headers, body);
  }

  @AllowStaff()
  @Post('session')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: start the check with which a face is registered' })
  @ApiResponse({ status: 200, type: FaceSessionAnswerDto })
  @ApiResponse({ status: 409, description: 'FACE_CONSENT_NEEDED. FACE_ALREADY_REGISTERED: only HR can ask for a new picture.' })
  @ApiResponse({ status: 429, description: 'TOO_MANY: 5 in ten minutes, 20 a day. details.retryAfterSeconds says how long to wait.' })
  @ApiResponse({ status: 503, description: 'FACE_SERVICE_AWAY.' })
  session(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<PhoneSession> {
    return this.faces.session(user, req.headers);
  }

  @AllowStaff()
  @Post('session/:sessionId/result')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: the check is over. The server asks Amazon how it went, and keeps the picture' })
  @ApiResponse({ status: 200, type: FaceSessionResultAnswerDto })
  @ApiResponse({ status: 404, description: 'FACE_SESSION_NOT_FOUND: not a session of this person, too long ago, or from before a no or before HR asked for a new picture.' })
  @ApiResponse({ status: 409, description: 'FACE_CONSENT_NEEDED. FACE_ALREADY_REGISTERED: by another session.' })
  @ApiResponse({ status: 503, description: 'FACE_SERVICE_AWAY.' })
  result(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('sessionId', new ParseUUIDPipe()) sessionId: string): Promise<SessionResult> {
    return this.faces.result(user, req.headers, sessionId);
  }

  @AllowStaff()
  @Post('compare')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(PhotoUploadInterceptor)
  @ApiOperation({ summary: 'HR app: whether a photo looks like the registered picture, before the check-in is sent. It decides nothing' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['photo'], properties: { photo: { type: 'string', format: 'binary', description: `One JPEG of at most ${MAX_PHOTO_BYTES} bytes` } } } })
  @ApiResponse({ status: 200, type: FaceMatchAnswerDto })
  @ApiResponse({ status: 400, description: 'BAD_PHOTO: no file, not a JPEG that can be read, or too big.' })
  @ApiResponse({ status: 429, description: 'TOO_MANY: 30 an hour. details.retryAfterSeconds says how long to wait.' })
  compare(@CurrentUser() user: RequestUser, @Req() req: Request, @UploadedFile() photo: Express.Multer.File | undefined): Promise<{ match: CheckResult }> {
    return this.faces.compare(user, req.headers, photo?.buffer);
  }
}
