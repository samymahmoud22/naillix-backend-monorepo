import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentStatus, PaymentEntityType, PaymentChannel } from '@prisma/client';
export class CheckoutResponse {
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: PaymentStatus }) status!: PaymentStatus;
  @ApiProperty({ type: String, nullable: true }) checkoutUrl!: string | null;
}
export class RefundView {
  @ApiProperty() id!: string;
  @ApiProperty() amountMinor!: number;
  @ApiProperty({ enum: ['pending', 'review', 'confirmed'] }) status!: string;
  @ApiProperty() createdAt!: Date;
}
export class ReceiptReference {
  @ApiProperty() id!: string;
  @ApiProperty() invoiceNumber!: string;
}
export class PaymentView {
  @ApiProperty() id!: string;
  @ApiProperty() referenceCode!: string;
  @ApiProperty({ enum: PaymentEntityType }) entityType!: PaymentEntityType;
  @ApiProperty() entityId!: string;
  @ApiProperty() amountEgp!: string;
  @ApiProperty() refundedAmountEgp!: string;
  @ApiProperty({ enum: ['EGP'] }) currency!: 'EGP';
  @ApiProperty({ enum: PaymentStatus }) status!: PaymentStatus;
  @ApiProperty({ enum: PaymentChannel }) method!: PaymentChannel;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) verifiedAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) refundedAt!: Date | null;
  @ApiProperty({ type: ReceiptReference, nullable: true }) invoice!: ReceiptReference | null;
  @ApiProperty({ type: [RefundView] }) refunds!: RefundView[];
}
export class AdminPaymentView extends PaymentView {
  @ApiPropertyOptional({ type: String, nullable: true }) reviewReason?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) paymobOrderId?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) providerTxnId?: string | null;
}
