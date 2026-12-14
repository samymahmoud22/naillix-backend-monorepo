import { Module } from '@nestjs/common';
import { WebhookVerificationService } from './webhook-verification.service';
import {
  PaymentsController,
  BillingController,
  WebhookController,
  AdminPaymentsController,
} from './payments.controller';
import { PaymentsService } from './payments.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentProviderPort, PaymobAdapter } from './payment-provider';
import { RefundService } from './refund.service';
import { BillingService } from './billing.service';
@Module({
  controllers: [PaymentsController, WebhookController, BillingController, AdminPaymentsController],
  exports: [PaymentsService, PaymentProviderPort, PaymentReconciliationService],
  providers: [
    PaymentsService,
    WebhookVerificationService,
    PaymentReconciliationService,
    RefundService,
    BillingService,
    { provide: PaymentProviderPort, useClass: PaymobAdapter },
  ],
})
export class PaymentsModule {}
