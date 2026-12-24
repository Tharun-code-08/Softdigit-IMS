import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '../workflow-engine/workflow-engine.module';
import { HrDoor } from './hr-door.service';
import { HrOffice } from './hr-office.service';

@Module({ imports: [WorkflowEngineModule], providers: [HrOffice, HrDoor], exports: [HrOffice, HrDoor] })
export class HrOfficeModule {}
