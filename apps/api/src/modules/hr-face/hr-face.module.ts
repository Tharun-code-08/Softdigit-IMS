import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { CacheModule } from '../../common/cache/cache.module';
import { StorageModule } from '../../common/storage/storage.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { MeService } from '../attendance/me.service';
import { StaffLoginsModule } from '../staff-logins/staff-logins.module';
import { AwsFaceGateway } from './aws-face-gateway';
import { FaceGateway } from './face-gateway';
import { FaceMemory } from './face-memory.service';
import { FacePictures } from './face-pictures.service';
import { FaceStates } from './face-state.service';
import { FaceUpkeep } from './face-upkeep.service';
import { FACES_CLEAN_UP_QUEUE, FACES_QUEUE, FacesCleanUpProcessor, FacesProcessor, FacesScheduler } from './face.jobs';
import { HrFacesController } from './hr-faces.controller';
import { HrFacesService } from './hr-faces.service';
import { MyFaceController } from './my-face.controller';
import { MyFaceService } from './my-face.service';
import { PunchFaces } from './punch-faces.service';

/** The face check: the yes or no of each person, their registered picture, and the comparison with the photos of their check-ins. Attendance uses it, and never the other way round. */
@Module({
  imports: [CacheModule, WorkflowEngineModule, HrOfficeModule, StaffLoginsModule, StorageModule, BullModule.registerQueue({ name: FACES_QUEUE }, { name: FACES_CLEAN_UP_QUEUE })],
  controllers: [MyFaceController, HrFacesController],
  providers: [MeService, { provide: FaceGateway, useClass: AwsFaceGateway }, FaceMemory, FacePictures, FaceStates, PunchFaces, MyFaceService, HrFacesService, FaceUpkeep, FacesScheduler, FacesProcessor, FacesCleanUpProcessor],
  exports: [FaceStates, PunchFaces, HrFacesService],
})
export class HrFaceModule {}
