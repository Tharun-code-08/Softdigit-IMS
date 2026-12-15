import { Global, Module } from '@nestjs/common';
import { CacheModule } from '../cache/cache.module';
import { OpsSignalsService } from './ops-signals.service';

/** Global so the webhook, sign-in code and push paths can record a signal without new module imports. */
@Global()
@Module({ imports: [CacheModule], providers: [OpsSignalsService], exports: [OpsSignalsService] })
export class OpsSignalsModule {}
