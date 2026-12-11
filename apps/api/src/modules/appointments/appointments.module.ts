import { Module } from '@nestjs/common';
import { DoctorsModule } from '../doctors/doctors.module';
import { ScansModule } from '../scans/scans.module';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { BookingCalendar } from './booking-calendar';
import { BookingExpiry } from './booking-expiry';

@Module({
  imports: [DoctorsModule, ScansModule],
  controllers: [AppointmentsController],
  providers: [AppointmentsService, BookingCalendar, BookingExpiry],
})
export class AppointmentsModule {}
