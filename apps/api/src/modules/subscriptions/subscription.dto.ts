import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentChannel } from '@prisma/client';
import {
  IsUUID,
  IsEnum,
  IsIn,
  IsBoolean,
  IsInt,
  ValidateIf,
  Matches,
  Min,
  Max,
  IsOptional,
} from 'class-validator';
import { Type } from 'class-transformer';
export class PlanFilter {
  @ApiPropertyOptional({ enum: ['patient', 'doctor'] })
  @IsOptional()
  @IsIn(['patient', 'doctor'])
  role?: 'patient' | 'doctor';
}
export class PageDto {
  @ApiPropertyOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ApiPropertyOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}
class CheckoutDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() requestKey!: string;
  @ApiProperty({ enum: PaymentChannel }) @IsEnum(PaymentChannel) method!: PaymentChannel;
}
export class PurchaseDto extends CheckoutDto {
  @ApiProperty() @Matches(/^naillix_[a-z0-9_]{1,42}$/) planCode!: string;
}
export class RenewDto extends CheckoutDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() subscriptionId!: string;
}
export class CancelDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() subscriptionId!: string;
  @ApiPropertyOptional({ enum: ['cost', 'unused', 'other'] })
  @ValidateIf((_, v) => v !== undefined)
  @IsIn(['cost', 'unused', 'other'])
  reason?: string;
}
export class PaymentMethodDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() paymentMethodId!: string;
}
export class PlanUpdate {
  @ApiPropertyOptional() @ValidateIf((_, v) => v !== undefined) @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ description: 'Decimal EGP. Each edit resets confirmation.' })
  @ValidateIf((_, v) => v !== undefined)
  @Matches(/^\d{1,8}(\.\d{1,2})?$/)
  priceEgp?: string;
}
export class PlanView {
  @ApiProperty() code!: string;
  @ApiProperty() description!: string;
  @ApiProperty() nameEn!: string;
  @ApiProperty() nameAr!: string;
  @ApiProperty() targetRole!: string;
  @ApiProperty() billingInterval!: string;
  @ApiProperty() priceEgp!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() isPriceConfirmed!: boolean;
  @ApiProperty({ type: [String] }) features!: string[];
}
export class PeriodView {
  @ApiProperty() id!: string;
  @ApiProperty() planCode!: string;
  @ApiProperty() status!: string;
  @ApiProperty() currentPeriodStart!: Date;
  @ApiProperty() currentPeriodEnd!: Date;
  @ApiProperty({ type: Date, nullable: true }) canceledAt!: Date | null;
  @ApiProperty({ type: String, nullable: true }) cancellationReason!: string | null;
  @ApiProperty({ type: String, nullable: true }) paymentMethodId!: string | null;
  @ApiProperty({ type: String, nullable: true }) priceEgp!: string | null;
  @ApiProperty({ type: String, nullable: true }) currency!: string | null;
  @ApiProperty({ type: String, nullable: true }) billingInterval!: string | null;
  @ApiProperty({ type: String, nullable: true }) reference!: string | null;
  @ApiProperty({ type: String, nullable: true }) receiptId!: string | null;
  @ApiProperty({ type: String, nullable: true }) refundedEgp!: string | null;
}
export class MembershipView {
  @ApiProperty({ type: PeriodView, nullable: true }) current!: PeriodView | null;
  @ApiProperty({ type: PeriodView, nullable: true }) upcoming!: PeriodView | null;
  @ApiProperty({ type: String, nullable: true }) pendingReference!: string | null;
  @ApiProperty({ type: String, nullable: true }) renewableId!: string | null;
  @ApiProperty({ type: [String] }) features!: string[];
}
