import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import {
  CreateExtensionRecordDto,
  ExtensionRecordsQueryDto,
  ExtensionRevisionDto,
  TransitionExtensionRecordDto,
  UpdateExtensionRecordDto,
} from './dto/extensions.dto';
import { entityKeyPipe, extensionIdPipe, screenKeyPipe } from './extension-params';
import { ExtensionRuntimeService } from './extension-runtime.service';

const uuid = new ParseUUIDPipe({ version: '4' });

/**
 * Screens and records of enabled extensions (#196). Not tied to one module: each
 * extension names the modules it requires, and ExtensionRuntimeService refuses it
 * while any of them is unavailable. Every route authorises in the service against
 * the extension permissions, which only users holding the mapped system
 * permissions have.
 */
@ApiTags('extensions')
@ApiBearerAuth()
@AuthenticatedOnly('ExtensionRuntimeService checks each screen and record against the extension permissions derived from the user\'s own role permissions')
@Controller('extensions')
export class ExtensionRuntimeController {
  constructor(private readonly runtime: ExtensionRuntimeService) {}

  @Get(':extensionId/screens/:screenKey')
  @ApiOperation({ summary: 'A screen definition with the fields and actions this user may use' })
  screen(@CurrentUser() user: RequestUser, @Param('extensionId', extensionIdPipe) extensionId: string, @Param('screenKey', screenKeyPipe) screenKey: string) {
    return this.runtime.screen(user, extensionId, screenKey);
  }

  @Get(':extensionId/entities/:entityKey/records')
  @ApiOperation({ summary: 'Records of an extension entity, newest first' })
  list(
    @CurrentUser() user: RequestUser,
    @Param('extensionId', extensionIdPipe) extensionId: string,
    @Param('entityKey', entityKeyPipe) entityKey: string,
    @Query() query: ExtensionRecordsQueryDto,
  ) {
    return this.runtime.listRecords(user, extensionId, entityKey, query);
  }

  @Get(':extensionId/entities/:entityKey/records/:id')
  get(
    @CurrentUser() user: RequestUser,
    @Param('extensionId', extensionIdPipe) extensionId: string,
    @Param('entityKey', entityKeyPipe) entityKey: string,
    @Param('id', uuid) id: string,
  ) {
    return this.runtime.getRecord(user, extensionId, entityKey, id);
  }

  @Post(':extensionId/entities/:entityKey/records')
  @ApiOperation({ summary: 'record.create' })
  create(
    @CurrentUser() user: RequestUser,
    @Param('extensionId', extensionIdPipe) extensionId: string,
    @Param('entityKey', entityKeyPipe) entityKey: string,
    @Body() body: CreateExtensionRecordDto,
  ) {
    return this.runtime.createRecord(user, extensionId, entityKey, body.data);
  }

  @Put(':extensionId/entities/:entityKey/records/:id')
  @ApiOperation({ summary: 'record.update' })
  update(
    @CurrentUser() user: RequestUser,
    @Param('extensionId', extensionIdPipe) extensionId: string,
    @Param('entityKey', entityKeyPipe) entityKey: string,
    @Param('id', uuid) id: string,
    @Body() body: UpdateExtensionRecordDto,
  ) {
    return this.runtime.updateRecord(user, extensionId, entityKey, id, body.data, body.revision);
  }

  @Post(':extensionId/entities/:entityKey/records/:id/transitions')
  @HttpCode(200)
  @ApiOperation({ summary: 'record.transition: run a declared workflow transition' })
  transition(
    @CurrentUser() user: RequestUser,
    @Param('extensionId', extensionIdPipe) extensionId: string,
    @Param('entityKey', entityKeyPipe) entityKey: string,
    @Param('id', uuid) id: string,
    @Body() body: TransitionExtensionRecordDto,
  ) {
    return this.runtime.transition(user, extensionId, entityKey, id, body.transition, body.revision);
  }

  @Delete(':extensionId/entities/:entityKey/records/:id')
  @ApiOperation({ summary: 'record.delete' })
  remove(
    @CurrentUser() user: RequestUser,
    @Param('extensionId', extensionIdPipe) extensionId: string,
    @Param('entityKey', entityKeyPipe) entityKey: string,
    @Param('id', uuid) id: string,
    @Query() query: ExtensionRevisionDto,
  ) {
    return this.runtime.deleteRecord(user, extensionId, entityKey, id, query.revision);
  }
}
