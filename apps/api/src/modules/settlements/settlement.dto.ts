import { ApiProperty as Field, ApiPropertyOptional as Optional } from '@nestjs/swagger';
import { FinanceKind, SettlementStatus } from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsUUID,
  IsString,
  Matches,
  MaxLength,
  IsISO8601,
} from 'class-validator';
import { PageDto } from '../subscriptions/subscription.dto';
export class BankInput {
  @Field({ writeOnly: true }) @Matches(/^EG[0-9]{27}$/) iban!: string;
  @Field({ writeOnly: true }) @IsString() @MaxLength(256) currentPassword!: string;
}
export class BankView {
  @Field({ type: String, nullable: true }) last4!: string | null;
  @Field() ownershipVerified!: boolean;
}
export class DateFilter {
  @Optional({ description: 'Inclusive UTC instant' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/T.*Z$/)
  from?: string;
  @Optional({ description: 'Exclusive UTC instant' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/T.*Z$/)
  to?: string;
}
export class Overview extends DateFilter {
  @Optional({ enum: ['week', 'month', 'year'] })
  @IsOptional()
  @IsIn(['week', 'month', 'year'])
  period?: 'week' | 'month' | 'year';
}
export class History extends PageDto {
  @Optional() @IsOptional() @IsISO8601({ strict: true }) @Matches(/T.*Z$/) from?: string;
  @Optional() @IsOptional() @IsISO8601({ strict: true }) @Matches(/T.*Z$/) to?: string;
}
export class EntryQuery extends History {
  @Optional({ enum: FinanceKind }) @IsOptional() @IsEnum(FinanceKind) kind?: FinanceKind;
}
export class Batches extends History {
  @Optional({ enum: SettlementStatus })
  @IsOptional()
  @IsEnum(SettlementStatus)
  status?: SettlementStatus;
}
export class AdminQuery extends Batches {
  @Optional() @IsOptional() @IsUUID() doctorId?: string;
}
export class Summary {
  @Field() currency!: string;
  @Field() captured!: string;
  @Field() gross!: string;
  @Field() clinic!: string;
  @Field() video!: string;
  @Field({ type: String, nullable: true }) commission!: string | null;
  @Field() pendingGross!: string;
  @Field() available!: string;
  @Field() allocated!: string;
  @Field() paid!: string;
  @Field() refunded!: string;
  @Field() corrections!: string;
  @Field() reviewGross!: string;
  @Field() commissionStatus!: string;
  @Field({ type: Date, nullable: true }) nextPreparation!: Date | null;
  @Field() payoutStatus!: string;
}
export class EntryView {
  @Field() id!: string;
  @Field() reference!: string;
  @Field() kind!: string;
  @Field() visitType!: string;
  @Field() amount!: string;
  @Field() currency!: string;
  @Field() at!: Date;
  @Field({ type: String, nullable: true }) settlementId!: string | null;
  @Field({ type: String, nullable: true }) policy!: string | null;
  @Field({ type: Number, nullable: true }) rateBps!: number | null;
}
export class StatusView {
  @Field({ enum: SettlementStatus }) status!: SettlementStatus;
}
export class ItemView {
  @Field() consultationId!: string;
  @Field() amount!: string;
  @Field({ type: String, nullable: true }) gross!: string | null;
  @Field({ type: Number, nullable: true }) rateBps!: number | null;
  @Field({ type: String, nullable: true }) reference!: string | null;
}
export class SettlementView extends StatusView {
  @Field() id!: string;
  @Field() doctorId!: string;
  @Field() currency!: string;
  @Field() total!: string;
  @Field() count!: number;
  @Field() periodStart!: Date;
  @Field() periodEnd!: Date;
  @Field() scheduledPayoutDate!: Date;
  @Field({ type: Date, nullable: true }) paidAt!: Date | null;
  @Field({ type: String, nullable: true }) bankLast4!: string | null;
  @Field({ type: String, nullable: true }) gross!: string | null;
  @Field({ type: String, nullable: true }) commission!: string | null;
  @Optional({ type: [ItemView] }) items?: ItemView[];
}
export class IssueView {
  @Field() id!: string;
  @Field() sourceId!: string;
  @Field() reason!: string;
  @Field() createdAt!: Date;
}
export class AuditView {
  @Field() id!: string;
  @Field() action!: string;
  @Field({ type: String, nullable: true }) actorId!: string | null;
  @Field({ type: String, nullable: true }) targetId!: string | null;
  @Field() createdAt!: Date;
}
