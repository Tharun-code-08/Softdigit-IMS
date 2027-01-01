import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { ArticleDto, ArticlesQueryDto } from './articles.dto';
import { ArticlesService } from './articles.service';

const uuid = new ParseUUIDPipe();

/** Help articles for staff (#1175): whoever answers reads them, managers write them. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('articles')
@Controller('crm/articles')
export class ArticlesController {
  constructor(private readonly articles: ArticlesService) {}

  @RequirePermission('crm_lead:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: ArticlesQueryDto) {
    return this.articles.list(user, query);
  }

  @RequirePermission('crm_lead:manage')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: ArticleDto) {
    return this.articles.create(user, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Put(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ArticleDto) {
    return this.articles.update(user, id, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.articles.remove(user, id);
  }
}
