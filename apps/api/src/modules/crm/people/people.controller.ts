import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeatureGuard } from '../setup/crm-feature.guard';
import { DuplicatesService } from './duplicates.service';
import { AddOrganisationDto, AddPersonDto, ChangeOrganisationDto, ChangePersonDto, DuplicatesDto, MergeOrganisationsDto, NotSameDto } from './people.dto';
import { PeopleService } from './people.service';

const uuid = new ParseUUIDPipe();

/** The pages of people and companies (#1171). Who reaches which is decided in `access/crm-access.ts`, as for leads. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@Controller('crm')
export class PeopleController {
  constructor(
    private readonly people: PeopleService,
    private readonly duplicates: DuplicatesService,
  ) {}

  @RequirePermission('crm_lead:read')
  @Get('people/:id')
  @ApiOperation({ summary: 'A person and everything the shop has with them; a part the reader may not open is null' })
  person(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.people.person(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Post('people')
  @ApiOperation({ summary: 'A person without a lead. 409 KNOWN_PERSON with the id when this person knows them already' })
  addPerson(@CurrentUser() user: RequestUser, @Body() dto: AddPersonDto) {
    return this.people.addPerson(user, dto);
  }

  @RequirePermission('crm_lead:write')
  @Patch('people/:id')
  changePerson(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ChangePersonDto) {
    return this.people.changePerson(user, id, dto);
  }

  @RequirePermission('crm_lead:read')
  @Get('organisations/:id')
  organisation(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.people.organisation(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Post('organisations')
  addOrganisation(@CurrentUser() user: RequestUser, @Body() dto: AddOrganisationDto) {
    return this.people.addOrganisation(user, dto);
  }

  @RequirePermission('crm_lead:write')
  @Patch('organisations/:id')
  changeOrganisation(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ChangeOrganisationDto) {
    return this.people.changeOrganisation(user, id, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Post('organisations/merge')
  @HttpCode(200)
  mergeOrganisations(@CurrentUser() user: RequestUser, @Body() dto: MergeOrganisationsDto) {
    return this.people.mergeOrganisations(user, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Get('duplicates')
  @ApiOperation({ summary: 'Up to 50 pairs of people or companies that are probably the same' })
  list(@CurrentUser() user: RequestUser, @Query() { of }: DuplicatesDto) {
    return this.duplicates.list(user, of ?? 'people');
  }

  @RequirePermission('crm_lead:manage')
  @Post('duplicates/not-same')
  @HttpCode(200)
  notSame(@CurrentUser() user: RequestUser, @Body() { of, aId, bId }: NotSameDto) {
    return this.duplicates.notSame(user, of ?? 'people', aId, bId);
  }
}
