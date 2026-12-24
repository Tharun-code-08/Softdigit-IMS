import { Body, Controller, Header, HttpCode, Param, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowAfterLastDay } from '../../common/decorators/after-last-day.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import type { Checked } from '../hr-setup/refusals';
import { PhotoUploadInterceptor } from './photo-upload.interceptor';
import { MAX_PHOTO_BYTES } from './punch-photo';
import { PunchPhotosService } from './punch-photos.service';
import { PhotoSentAnswerDto, PunchBodyDto, PunchBodyPipe, PunchSentAnswerDto, type PhotoSentDto, type PunchAnswerDto } from './punches.dto';
import { PunchesService } from './punches.service';

/** The signed-in person's own check-ins: the employee comes from the login, never from the address or the body. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own check-ins, by the employee their login is linked to")
@Controller('hr/me/punches')
export class PunchesController {
  constructor(
    private readonly punches: PunchesService,
    private readonly photos: PunchPhotosService,
  ) {}

  // The switch is not checked by HrAttendanceGuard: a check-in that is too old, and one that is known, come before it.
  @AllowStaff()
  @AllowAfterLastDay('SEND')
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: check in or out. The same key again gives the same check-in' })
  @ApiBody({ type: PunchBodyDto })
  @ApiResponse({ status: 201, type: PunchSentAnswerDto, description: 'Stored, also with the state REFUSED.' })
  @ApiResponse({ status: 400, description: 'BAD_CHECK_IN: the content cannot be read; the app stops sending it. Another code: not called from the HR app.' })
  @ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
  @ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE, ATTENDANCE_OFF: the app tries again later.' })
  @ApiResponse({ status: 409, description: 'TOO_OLD (more than 35 days), KEY_USED (the key with other content): the app stops sending it. NOT_WORKING_THEN, ATTENDANCE_NOT_STARTED: it tries again later.' })
  @ApiResponse({ status: 429, description: 'TOO_MANY: more than 60 on one day; the app tries again later.' })
  send(@CurrentUser() user: RequestUser, @Req() req: Request, @Body(new PunchBodyPipe()) body: Checked<PunchBodyDto>): Promise<PunchAnswerDto> {
    return this.punches.receive(user, req.headers, body);
  }

  // Also while attendance is switched off: the check-in is stored already.
  @AllowStaff()
  @AllowAfterLastDay('SEND')
  @Post(':id/photo')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(PhotoUploadInterceptor)
  @ApiOperation({ summary: 'HR app: the photo of a check-in. A second one changes nothing' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['photo'], properties: { photo: { type: 'string', format: 'binary', description: `One JPEG of at most ${MAX_PHOTO_BYTES} bytes` } } } })
  @ApiResponse({ status: 200, type: PhotoSentAnswerDto, description: 'The phone deletes its photo.' })
  @ApiResponse({ status: 400, description: 'BAD_PHOTO: no file, not a JPEG that can be read, or too big; the phone deletes the photo. Another code: not called from the HR app, or the upload broke off.' })
  @ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
  @ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE: the app tries again later.' })
  @ApiResponse({ status: 404, description: 'PUNCH_NOT_FOUND: this employee has no such check-in; the phone deletes the photo.' })
  @ApiResponse({ status: 503, description: 'PHOTO_NOT_STORED: the app tries again later.' })
  sendPhoto(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('id') id: string, @UploadedFile() photo: Express.Multer.File | undefined): Promise<PhotoSentDto> {
    return this.photos.receive(user, req.headers, id, photo?.buffer);
  }
}
