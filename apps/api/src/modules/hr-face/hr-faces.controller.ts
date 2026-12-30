import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { DoneAnswerDto } from '../attendance/attendance.dto';
import { HrAttendanceGuard } from '../hr-setup/hr-attendance.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { AskFaceAgainDto, ConfirmFaceDto, FacePersonAnswerDto, FacesToConfirmAnswerDto, OpenedFaceAnswerDto, type FacePersonDto, type FaceToConfirmDto, type OpenedFaceDto } from './hr-faces.dto';
import { HrFacesService } from './hr-faces.service';

@ApiTags('attendance')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@RequirePermission('employee:write', 'attendance:private')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON: without the face check. OWN_RECORD, OWNER_ONLY: only the Owner sees and confirms the own picture. Or the right is missing.' })
@Controller('attendance/faces')
export class HrFacesController {
  constructor(private readonly faces: HrFacesService) {}

  @Get()
  @ApiOperation({ summary: 'The registered pictures that wait for the caller to say that it is this person, without the pictures' })
  @ApiResponse({ status: 200, type: FacesToConfirmAnswerDto })
  toConfirm(@CurrentUser() user: RequestUser): Promise<FaceToConfirmDto[]> {
    return this.faces.toConfirm(user);
  }

  @Get(':employeeId')
  @ApiOperation({ summary: 'How one person stands with the face check, without the picture' })
  @ApiResponse({ status: 200, type: FacePersonAnswerDto })
  @ApiResponse({ status: 404, description: 'No such employee in the company.' })
  of(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string): Promise<FacePersonDto> {
    return this.faces.of(user, employeeId);
  }

  @Post(':employeeId/open')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'The registered picture. Each time is written to the audit log' })
  @ApiResponse({ status: 200, type: OpenedFaceAnswerDto })
  @ApiResponse({ status: 404, description: 'No such employee in the company, or no picture.' })
  @ApiResponse({ status: 503, description: 'PHOTO_NOT_OPENED: there is a picture, and it cannot be read now.' })
  open(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string): Promise<OpenedFaceDto> {
    return this.faces.openPicture(user, employeeId);
  }

  @Post(':employeeId/confirm')
  @ApiOperation({ summary: 'Say that the picture shows this person' })
  @ApiBody({ type: ConfirmFaceDto })
  @ApiResponse({ status: 201, type: DoneAnswerDto })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE: another picture, or it is confirmed already.' })
  confirm(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string, @Body(new NamedFields(ConfirmFaceDto)) dto: Checked<ConfirmFaceDto>): Promise<{ ok: true }> {
    return this.faces.confirm(user, employeeId, dto.id);
  }

  @Post(':employeeId/again')
  @ApiOperation({ summary: 'Delete the picture and ask the person for a new one' })
  @ApiBody({ type: AskFaceAgainDto })
  @ApiResponse({ status: 201, type: DoneAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE: another picture, or none any more.' })
  askAgain(@CurrentUser() user: RequestUser, @Param('employeeId', new ParseUUIDPipe()) employeeId: string, @Body(new NamedFields(AskFaceAgainDto)) dto: Checked<AskFaceAgainDto>): Promise<{ ok: true }> {
    return this.faces.askAgain(user, employeeId, dto.id, dto.reason);
  }
}
