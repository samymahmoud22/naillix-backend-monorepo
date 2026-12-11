import { Module } from '@nestjs/common';
import { DoctorsModule } from '../doctors/doctors.module';
import { ConsultationsController, VideoCallbacksController } from './consultations.controller';
import { ConsultationsService } from './consultations.service';
import { VideoService } from './video.service';
import { LiveKitProvider, VideoProviderPort } from './video-provider';
@Module({
  imports: [DoctorsModule],
  controllers: [ConsultationsController, VideoCallbacksController],
  providers: [
    ConsultationsService,
    VideoService,
    { provide: VideoProviderPort, useClass: LiveKitProvider },
  ],
})
export class ConsultationsModule {}
