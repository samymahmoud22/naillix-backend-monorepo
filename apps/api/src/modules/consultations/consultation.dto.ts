import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { ClinicalImpression, FollowUpInterval, ConsultationStatus } from '@prisma/client';
export class EmptyCommand {}
export class DeclineVisit {
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(1000) reason!: string;
}
export class ClinicalNotes {
  @ApiProperty({ enum: ClinicalImpression })
  @IsEnum(ClinicalImpression)
  impression!: ClinicalImpression;
  @ApiProperty({ enum: FollowUpInterval })
  @IsEnum(FollowUpInterval)
  followUpInterval!: FollowUpInterval;
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(6000) notesForPatient!: string;
}
export class RatingInput {
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5) rating!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}
export class VisitState {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ConsultationStatus }) status!: ConsultationStatus;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) startedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) completedAt!: Date | null;
  @ApiProperty() version!: number;
}
export class NotesView extends ClinicalNotes {
  @ApiProperty() createdAt!: Date;
}
export class RatingView {
  @ApiProperty() rating!: number;
  @ApiProperty({ type: String, nullable: true }) comment!: string | null;
  @ApiProperty() createdAt!: Date;
}
export class VideoCredentials {
  @ApiProperty() url!: string;
  @ApiProperty({ description: 'Single-use signaling credential for this participant and room' })
  token!: string;
  @ApiProperty() expiresAt!: Date;
}
