import { Module } from '@nestjs/common';
import { MaterialRequestLinksService } from './material-request-links.service';

/** B3.3c: links documents to material requests. Its own module, so purchasing modules can use it without a cycle. */
@Module({ providers: [MaterialRequestLinksService], exports: [MaterialRequestLinksService] })
export class MaterialRequestLinksModule {}
