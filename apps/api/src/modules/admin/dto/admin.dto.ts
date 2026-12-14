import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AdminInvitationStatus,
  ConsultationStatus,
  ConsultationType,
  PaymentStatus,
  SubscriptionStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

// ----------------------------------------------------------------------------
// Dashboard & Analytics DTOs
// ----------------------------------------------------------------------------

export class AdminDateRangeQueryDto {
  @ApiPropertyOptional({ description: 'Start ISO-8601 UTC date (bounded max 366 days)' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'End ISO-8601 UTC date' })
  @IsOptional()
  @IsDateString()
  to?: string;
}

export class AdminDashboardMetricsDto {
  @ApiProperty() windowFrom!: string;
  @ApiProperty() windowTo!: string;
  @ApiProperty() totalPatients!: number;
  @ApiProperty() activePatients!: number;
  @ApiProperty() totalDoctors!: number;
  @ApiProperty() verifiedDoctors!: number;
  @ApiProperty() pendingDoctorVerifications!: number;
  @ApiProperty() suspendedAccounts!: number;
  @ApiProperty() totalAppointments!: number;
  @ApiProperty() upcomingAppointments!: number;
  @ApiProperty() completedConsultations!: number;
  @ApiProperty() cancelledConsultations!: number;
  @ApiProperty() totalAiScans!: number;
  @ApiProperty() activeSubscriptions!: number;
  @ApiProperty() generatedAt!: string;
}

export class AdminFinancialDashboardDto {
  @ApiProperty() windowFrom!: string;
  @ApiProperty() windowTo!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() verifiedPaymentsCount!: number;
  @ApiProperty() failedPaymentsCount!: number;
  @ApiProperty() cancelledPaymentsCount!: number;
  @ApiProperty() grossVerifiedPaymentsEgp!: string;
  @ApiProperty() subscriptionPaymentsEgp!: string;
  @ApiProperty() consultationPaymentsEgp!: string;
  @ApiProperty() refundsTotalEgp!: string;
  @ApiProperty() netCapturedAfterRefundsEgp!: string;
  @ApiProperty() doctorLiabilitiesEgp!: string;
  @ApiProperty() approvedCommissionsEgp!: string;
  @ApiProperty() pendingSettlementsCount!: number;
  @ApiProperty() pendingSettlementsEgp!: string;
  @ApiProperty() completedSettlementsCount!: number;
  @ApiProperty() completedSettlementsEgp!: string;
  @ApiProperty() openFinancialDiscrepanciesCount!: number;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  paymentMethodBreakdown!: Record<string, number>;
  @ApiProperty() dailyRevenueSeries!: Array<{
    date: string;
    verifiedPaymentsEgp: string;
    count: number;
  }>;
  @ApiProperty() note!: string;
  @ApiProperty() generatedAt!: string;
}

// ----------------------------------------------------------------------------
// Roles & Invitations DTOs
// ----------------------------------------------------------------------------

export class AssignAdminRoleDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  userId!: string;

  @ApiProperty({ example: 'verification_admin' })
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  roleCode!: string;
}

export class RevokeAdminRoleDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  userId!: string;

  @ApiProperty({ example: 'verification_admin' })
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  roleCode!: string;
}

export class CreateAdminInvitationDto {
  @ApiProperty({ example: 'reviewer@naillix.test' })
  @IsEmail()
  @MaxLength(255)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  email!: string;

  @ApiPropertyOptional({ enum: [UserRole.admin, UserRole.doctor], default: UserRole.admin })
  @IsOptional()
  @IsEnum(UserRole)
  targetUserRole?: UserRole;

  @ApiPropertyOptional({
    description:
      'Required when targetUserRole is admin (e.g. verification_admin, financial_reviewer)',
    example: 'verification_admin',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  adminRoleCode?: string;
}

export class AcceptAdminInvitationDto {
  @ApiProperty({ description: 'Single-use invitation token delivered via email' })
  @IsString()
  @MinLength(32)
  @MaxLength(256)
  token!: string;

  @ApiProperty({ example: 'Dr. Invited Admin' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName!: string;

  @ApiProperty({ minLength: 10, maxLength: 128 })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  password!: string;
}

export class ListInvitationsQueryDto {
  @ApiPropertyOptional({ enum: AdminInvitationStatus })
  @IsOptional()
  @IsEnum(AdminInvitationStatus)
  status?: AdminInvitationStatus;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

// ----------------------------------------------------------------------------
// Patient & Account Management DTOs
// ----------------------------------------------------------------------------

export class AdminListPatientsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: UserStatus })
  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class AdminAccountStatusMutationDto {
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

// ----------------------------------------------------------------------------
// Operational Views DTOs (Appointments, Consultations, Scans, Subscriptions)
// ----------------------------------------------------------------------------

export class AdminListAppointmentsQueryDto {
  @ApiPropertyOptional({ enum: ConsultationStatus })
  @IsOptional()
  @IsEnum(ConsultationStatus)
  status?: ConsultationStatus;

  @ApiPropertyOptional({ enum: ConsultationType })
  @IsOptional()
  @IsEnum(ConsultationType)
  type?: ConsultationType;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  doctorId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  patientId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class AdminListScansOpsQueryDto {
  @ApiPropertyOptional({ enum: ['queued', 'processing', 'completed', 'failed'] })
  @IsOptional()
  @IsString()
  processingState?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class AdminListSubscriptionsQueryDto {
  @ApiPropertyOptional({ enum: SubscriptionStatus })
  @IsOptional()
  @IsEnum(SubscriptionStatus)
  status?: SubscriptionStatus;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

// ----------------------------------------------------------------------------
// Audit Log & CSV Export DTOs
// ----------------------------------------------------------------------------

export class AdminListAuditLogsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  action?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  actorId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  targetType?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  targetId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: 'Opaque cursor from previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  cursor?: string;

  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class AdminExportPaymentsQueryDto extends AdminDateRangeQueryDto {
  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;
}
