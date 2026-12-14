import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DoctorDocumentType,
  DoctorVerificationStatus,
  DocumentVerificationStatus,
  UserRole,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

// ----------------------------------------------------------------------------
// Request DTOs
// ----------------------------------------------------------------------------

export class UploadVerificationDocumentDto {
  @ApiProperty({
    enum: DoctorDocumentType,
    example: DoctorDocumentType.medical_license,
    description:
      'Verification document category: medical_license, national_id, specialty_certificate',
  })
  @IsEnum(DoctorDocumentType)
  docType!: DoctorDocumentType;
}

export class VerificationChecklistDto {
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  licenseMatchesRegistry?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  identityMatchesNationalId?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  specialtyCertificateValid?: boolean;
}

export class AdminVerifyDoctorDto {
  @ApiProperty({
    enum: ['approve', 'request_changes', 'reject'],
    example: 'approve',
  })
  @IsIn(['approve', 'request_changes', 'reject'])
  decision!: 'approve' | 'request_changes' | 'reject';

  @ApiPropertyOptional({
    example: 'National ID photo is blurry; please re-upload a clear JPEG/PNG copy.',
    description: 'Required when decision is request_changes or reject',
  })
  @ValidateIf((o: AdminVerifyDoctorDto) => o.decision !== 'approve')
  @Transform(trimString)
  @IsString()
  @MaxLength(2000)
  reason?: string;

  @ApiPropertyOptional({
    enum: DoctorDocumentType,
    isArray: true,
    example: [DoctorDocumentType.national_id],
    description: 'Optional list of specific document types flagged as rejected during review',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(DoctorDocumentType, { each: true })
  rejectedDocTypes?: DoctorDocumentType[];

  @ApiPropertyOptional({ type: VerificationChecklistDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => VerificationChecklistDto)
  checklist?: VerificationChecklistDto;
}

export class AdminListVerificationApplicationsQueryDto {
  @ApiPropertyOptional({
    enum: DoctorVerificationStatus,
    description: 'Filter by doctor verification status',
  })
  @IsOptional()
  @IsEnum(DoctorVerificationStatus)
  status?: DoctorVerificationStatus;

  @ApiPropertyOptional({
    example: true,
    description: 'When true, filters only doctors who have submitted an application',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === undefined ? undefined : value === true || value === 'true' || value === '1',
  )
  @IsBoolean()
  submittedOnly?: boolean;

  @ApiPropertyOptional({ description: 'Search by doctor name, email, specialty, or clinic city' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ example: 1, default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 10, default: 10, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

// ----------------------------------------------------------------------------
// Response DTOs
// ----------------------------------------------------------------------------

export class VerificationDocumentMetadataDto {
  @ApiProperty({ example: 'd290f1ee-6c54-4b01-90e6-d701748f0851' })
  id!: string;

  @ApiProperty({ enum: DoctorDocumentType, example: DoctorDocumentType.medical_license })
  docType!: DoctorDocumentType;

  @ApiPropertyOptional({ nullable: true, example: 'application/pdf' })
  mimeType!: string | null;

  @ApiProperty({ example: 512000 })
  fileSizeBytes!: number;

  @ApiProperty({ enum: DocumentVerificationStatus, example: DocumentVerificationStatus.pending })
  status!: DocumentVerificationStatus;

  @ApiPropertyOptional({ nullable: true })
  reviewNotes!: string | null;

  @ApiPropertyOptional({ nullable: true })
  reviewedAt!: Date | null;

  @ApiProperty()
  uploadedAt!: Date;
}

export class VerificationDocumentUploadResponseDto extends VerificationDocumentMetadataDto {
  @ApiProperty({
    example: 'scanner_not_configured',
    description:
      'Reports malware scanner status explicitly (never claims clean unless an AV engine is configured)',
  })
  malwareScanStatus!: 'clean' | 'infected' | 'scanner_not_configured' | 'scanner_unavailable';
}

export class VerificationDocumentDownloadDto {
  @ApiProperty()
  documentId!: string;

  @ApiProperty({ enum: DoctorDocumentType })
  docType!: DoctorDocumentType;

  @ApiPropertyOptional({ nullable: true })
  mimeType!: string | null;

  @ApiProperty({
    description: 'Short-lived presigned attachment download URL (never permanent/public)',
  })
  presignedUrl!: string;

  @ApiProperty({ example: 300 })
  expiresInSec!: number;
}

export class VerificationHistoryEntryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'doctors.verification_submitted' })
  action!: string;

  @ApiPropertyOptional({ enum: UserRole, nullable: true })
  actorRole!: UserRole | null;

  @ApiPropertyOptional({ nullable: true })
  previousStatus!: string | null;

  @ApiPropertyOptional({ nullable: true })
  newStatus!: string | null;

  @ApiPropertyOptional({ nullable: true })
  docType!: string | null;

  @ApiPropertyOptional({ nullable: true })
  reason!: string | null;

  @ApiProperty()
  createdAt!: Date;
}

export class DoctorVerificationStatusResponseDto {
  @ApiProperty({ enum: DoctorVerificationStatus })
  verificationStatus!: DoctorVerificationStatus;

  @ApiPropertyOptional({ nullable: true })
  verificationNotes!: string | null;

  @ApiPropertyOptional({ nullable: true })
  verificationSubmittedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  verificationReviewedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  verifiedAt!: Date | null;

  @ApiProperty()
  verificationVersion!: number;

  @ApiProperty()
  isApplicationComplete!: boolean;

  @ApiProperty({ type: [String] })
  missingProfileFields!: string[];

  @ApiProperty({ enum: DoctorDocumentType, isArray: true })
  missingDocTypes!: DoctorDocumentType[];

  @ApiProperty({ enum: DoctorDocumentType, isArray: true })
  rejectedDocTypes!: DoctorDocumentType[];

  @ApiProperty()
  canUploadDocuments!: boolean;

  @ApiProperty()
  canSubmit!: boolean;

  @ApiProperty()
  canResubmit!: boolean;

  @ApiProperty({ type: [VerificationDocumentMetadataDto] })
  documents!: VerificationDocumentMetadataDto[];

  @ApiProperty({ type: [VerificationHistoryEntryDto] })
  history!: VerificationHistoryEntryDto[];
}

export class AdminVerificationApplicationSummaryDto {
  @ApiProperty()
  doctorId!: string;

  @ApiProperty()
  fullName!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  specialty!: string;

  @ApiProperty()
  yearsExperience!: number;

  @ApiPropertyOptional({ nullable: true })
  clinicCity!: string | null;

  @ApiProperty({ enum: DoctorVerificationStatus })
  verificationStatus!: DoctorVerificationStatus;

  @ApiPropertyOptional({ nullable: true })
  verificationSubmittedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  verificationReviewedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  verifiedAt!: Date | null;

  @ApiProperty()
  documentsCount!: number;

  @ApiProperty()
  isApplicationComplete!: boolean;
}

export class AdminVerificationApplicationDetailDto extends AdminVerificationApplicationSummaryDto {
  @ApiPropertyOptional({ nullable: true })
  phone!: string | null;

  @ApiPropertyOptional({ nullable: true })
  bio!: string | null;

  @ApiPropertyOptional({ nullable: true })
  medicalDegree!: string | null;

  @ApiPropertyOptional({ nullable: true })
  university!: string | null;

  @ApiPropertyOptional({ nullable: true })
  licenseNumber!: string | null;

  @ApiPropertyOptional({ nullable: true })
  licenseExpiresAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  clinicName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  clinicAddress!: string | null;

  @ApiPropertyOptional({ nullable: true })
  verificationNotes!: string | null;

  @ApiProperty()
  verificationVersion!: number;

  @ApiProperty({ type: [String] })
  missingProfileFields!: string[];

  @ApiProperty({ enum: DoctorDocumentType, isArray: true })
  missingDocTypes!: DoctorDocumentType[];

  @ApiProperty({ enum: DoctorDocumentType, isArray: true })
  rejectedDocTypes!: DoctorDocumentType[];

  @ApiProperty({ type: [VerificationDocumentMetadataDto] })
  documents!: VerificationDocumentMetadataDto[];

  @ApiProperty({ type: [VerificationHistoryEntryDto] })
  history!: VerificationHistoryEntryDto[];
}

export class AdminPaginatedVerificationApplicationsDto {
  @ApiProperty({ type: [AdminVerificationApplicationSummaryDto] })
  items!: AdminVerificationApplicationSummaryDto[];

  @ApiProperty()
  meta!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
