import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { PlatformReleasesService } from './platform-releases.service';

/**
 * The lowest phone and desktop app versions the platform still serves (release 12). Public: an app asks before
 * sign-in. Below the minimum, the app asks the person to update. No minimum set: every field is null.
 */
@ApiTags('app')
@Controller('app/minimum-version')
export class AppVersionsController {
  constructor(private readonly releases: PlatformReleasesService) {}

  @Public()
  @Get()
  @Header('Cache-Control', 'public, max-age=300')
  @ApiOperation({ summary: 'Minimum supported app version for Android, iOS and desktop (x.y.z, or null)' })
  minimum() {
    return this.releases.minVersions();
  }
}
