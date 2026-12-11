import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsTimeZone,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ConsultationStatus, ConsultationType } from '@prisma/client';
import { VisitType } from './booking-policy';

export class SlotQuery {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Owned appointment to reschedule. Preserves its duration.',
  })
  @IsOptional()
  @IsUUID()
  appointmentId?: string;
  @ApiProperty({ description: 'Calendar date in the doctor timezone', example: '2027-05-12' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;
  @ApiProperty({ enum: ['clinic', 'video'] }) @IsIn(['clinic', 'video']) type!: VisitType;
  @ApiPropertyOptional({
    description: 'IANA timezone for display. Defaults to the viewer timezone.',
  })
  @IsOptional()
  @IsTimeZone()
  timezone?: string;
}
export class CreateAppointment {
  @ApiProperty({ format: 'uuid' }) @IsUUID() doctorId!: string;
  @ApiProperty({ enum: ['clinic', 'video'] }) @IsIn(['clinic', 'video']) type!: VisitType;
  @ApiProperty({ format: 'date-time', description: 'Exact returned slot, including offset' })
  @IsString()
  @MaxLength(35)
  scheduledAt!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() scanId?: string;
  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;
}
export class BookingRevision {
  @ApiProperty({
    minimum: 0,
    description: 'Version from the last details response. Stale mutations return 409.',
  })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  version!: number;
}
export class MoveAppointment extends BookingRevision {
  @ApiProperty({ format: 'date-time' }) @IsString() @MaxLength(35) newScheduledAt!: string;
}
export class CancelAppointment extends BookingRevision {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
export class AppointmentFilters {
  @ApiPropertyOptional({ enum: ConsultationType })
  @IsOptional()
  @IsEnum(ConsultationType)
  type?: ConsultationType;
  @ApiPropertyOptional({ enum: ConsultationStatus })
  @IsOptional()
  @IsEnum(ConsultationStatus)
  status?: ConsultationStatus;
  @ApiPropertyOptional({ enum: ['today', 'upcoming', 'past'] })
  @IsOptional()
  @IsIn(['today', 'upcoming', 'past'])
  timeframe?: 'today' | 'upcoming' | 'past';
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
export class SlotDto {
  @ApiProperty({ format: 'date-time' }) scheduledAt!: Date;
  @ApiProperty({ format: 'date-time' }) endsAt!: Date;
  @ApiProperty({ description: 'Local start with offset and zone identifier' }) localStart!: string;
}
export class AvailabilityDto {
  @ApiProperty() doctorTimezone!: string;
  @ApiProperty() displayTimezone!: string;
  @ApiProperty() durationMin!: number;
  @ApiProperty({ type: [SlotDto] }) slots!: SlotDto[];
}
export class AppointmentSummary {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) doctorId!: string;
  @ApiProperty({ format: 'uuid' }) patientId!: string;
  @ApiProperty({ enum: ConsultationType }) type!: ConsultationType;
  @ApiProperty({ enum: ConsultationStatus }) status!: ConsultationStatus;
  @ApiProperty() version!: number;
  @ApiProperty({ format: 'date-time' }) scheduledAt!: Date;
  @ApiProperty() durationMin!: number;
  @ApiProperty({ description: 'Trusted decimal fee in EGP, two fractional digits' })
  feeEgp!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) holdExpiresAt!: Date | null;
}
export class AppointmentDetail extends AppointmentSummary {
  @ApiProperty({ type: String, nullable: true }) declineReason!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) startedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) completedAt!: Date | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) scanId!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  previousScheduledAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) canceledAt!: Date | null;
  @ApiProperty({ type: String, nullable: true }) cancellationReason!: string | null;
}
export class BookingPaymentMetadata {
  @ApiProperty() appointmentId!: string;
  @ApiProperty() patientId!: string;
  @ApiProperty() doctorId!: string;
  @ApiProperty() amount!: string;
  @ApiProperty({ enum: ['EGP'] }) currency!: 'EGP';
  @ApiProperty({ enum: ['pending_payment'] }) state!: 'pending_payment';
}
export class BookingReceipt {
  @ApiProperty({ type: AppointmentSummary }) appointment!: AppointmentSummary;
  @ApiProperty({ type: BookingPaymentMetadata, nullable: true })
  payment!: BookingPaymentMetadata | null;
  @ApiProperty() replayed!: boolean;
}
export class AppointmentPage {
  @ApiProperty({ type: [AppointmentSummary] }) items!: AppointmentSummary[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}
export class MoveReceipt extends AppointmentSummary {
  @ApiProperty({ example: '0.00' }) additionalFeeEgp!: string;
}
export class CancelReceipt extends AppointmentSummary {
  @ApiProperty({ enum: ['free_window', 'policy_pending'] }) cancellationWindow!:
    'free_window' | 'policy_pending';
  @ApiProperty({ format: 'date-time' }) canceledAt!: Date;
}
