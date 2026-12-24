import { Module } from '@nestjs/common';
import { WorkflowEngineModule } from '../workflow-engine/workflow-engine.module';
import { HrOffice } from './hr-office.service';

@Module({ imports: [WorkflowEngineModule], providers: [HrOffice], exports: [HrOffice] })
export class HrOfficeModule {}
