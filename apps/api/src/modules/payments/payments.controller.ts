import type { StreamableFile } from '@nestjs/common';
import type { MethodDisplay, Receipt } from './billing.service';
import type { ReviewEvent } from './payments.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiQuery,
  ApiTags,
  ApiOkResponse,
  ApiCreatedResponse,
} from '@nestjs/swagger';
import { CheckoutResponse, PaymentView, AdminPaymentView, RefundView } from './payment-responses';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminPermission, RequireAdminPermissions } from '../admin/admin-permissions';
import { RequireRecentMfa } from '../admin/recent-mfa.guard';
import { Public } from '../../common/decorators/public.decorator';
import { AuthRateLimit } from '../../common/decorators/auth-rate-limit.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { BillingService } from './billing.service';
import { PaymentsService } from './payments.service';
import { RefundService } from './refund.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { checkoutInput, refundInput, historyInput, pageInput, parse } from './payment.dto';
@ApiTags('Payments')
@ApiBearerAuth('jwt-access')
@Controller({ path: 'payments', version: '1' })
export class PaymentsController {
  constructor(private payments: PaymentsService) {}
  @Post('checkout')
  @ApiCreatedResponse({ type: CheckoutResponse })
  @Roles('patient')
  @Header('Cache-Control', 'no-store')
  @AuthRateLimit({ keyPrefix: 'pay-checkout', limit: 40 })
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['consultationId', 'requestKey', 'method'],
      properties: {
        consultationId: { type: 'string', format: 'uuid' },
        requestKey: { type: 'string', format: 'uuid' },
        method: { type: 'string', enum: ['bank_card', 'mobile_wallet', 'aman', 'masary', 'valu'] },
      },
    },
  })
  checkout(@CurrentUser() a: AuthenticatedUser, @Body() b: unknown): Promise<CheckoutResponse> {
    return this.payments.checkout(a, parse(checkoutInput, b));
  }
  @ApiOkResponse({ type: [PaymentView] })
  @Get()
  list(@CurrentUser() a: AuthenticatedUser, @Query() q: unknown): Promise<PaymentView[]> {
    return this.payments.list(a.id, parse(historyInput, q));
  }
  @ApiOkResponse({ type: PaymentView })
  @Get(':ref')
  detail(@CurrentUser() a: AuthenticatedUser, @Param('ref') ref: string): Promise<PaymentView> {
    return this.payments.detail(ref, a.id);
  }
}
@ApiTags('Paymob callback')
@Controller({ path: 'payments/paymob', version: '1' })
export class WebhookController {
  constructor(private reconciliation: PaymentReconciliationService) {}
  @Post('webhook')
  @Public()
  @HttpCode(200)
  @AuthRateLimit({ keyPrefix: 'pay-webhook', limit: 240, windowSec: 60 })
  @ApiQuery({ name: 'hmac', required: true })
  async callback(
    @Body() payload: unknown,
    @Query('hmac') hmac: unknown,
  ): Promise<{ received: boolean }> {
    await this.reconciliation.webhook(payload, hmac);
    return { received: true };
  }
}
@ApiTags('Billing')
@ApiBearerAuth('jwt-access')
@Controller({ path: 'billing', version: '1' })
export class BillingController {
  constructor(private billing: BillingService) {}
  @Get('invoices') invoices(
    @CurrentUser() a: AuthenticatedUser,
    @Query() q: unknown,
  ): Promise<Receipt[]> {
    return this.billing.invoices(a.id, parse(pageInput, q));
  }
  @Get('invoices/:id') invoice(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Receipt> {
    return this.billing.invoice(a.id, id);
  }
  @Get('invoices/:id/pdf') @Header('Cache-Control', 'private, no-store') pdf(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    return this.billing.pdf(a.id, id);
  }
  @Get('payment-methods') methods(@CurrentUser() a: AuthenticatedUser): Promise<MethodDisplay[]> {
    return this.billing.methods(a.id);
  }
  @Patch('payment-methods/:id/default') setDefault(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ id: string }> {
    return this.billing.changeMethod(a.id, id, false);
  }
  @Delete('payment-methods/:id') remove(
    @CurrentUser() a: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ id: string }> {
    return this.billing.changeMethod(a.id, id, true);
  }
}
@ApiTags('Payment administration')
@ApiBearerAuth('jwt-access')
@Roles('admin')
@AuthRateLimit({ keyPrefix: 'pay-admin', limit: 80 })
@Controller({ path: 'admin/payments', version: '1' })
export class AdminPaymentsController {
  constructor(
    private payments: PaymentsService,
    private refund: RefundService,
    private reconciliation: PaymentReconciliationService,
  ) {}
  @Get()
  @RequireAdminPermissions(AdminPermission.PAYMENTS_READ)
  list(@Query() q: unknown): Promise<AdminPaymentView[]> {
    return this.payments.list(undefined, parse(historyInput, q));
  }
  @Get('reviews')
  @RequireAdminPermissions(AdminPermission.PAYMENTS_READ)
  reviews(@Query() q: unknown): Promise<ReviewEvent[]> {
    return this.payments.reviews(parse(pageInput, q));
  }
  @ApiOkResponse({ type: AdminPaymentView })
  @Get(':ref')
  @RequireAdminPermissions(AdminPermission.PAYMENTS_READ)
  detail(@Param('ref') ref: string): Promise<AdminPaymentView> {
    return this.payments.detail(ref);
  }
  @Post(':ref/refunds')
  @RequireRecentMfa()
  @RequireAdminPermissions(AdminPermission.PAYMENTS_REFUND)
  @ApiCreatedResponse({ type: RefundView })
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['requestKey', 'amountMinor'],
      properties: {
        requestKey: { type: 'string', format: 'uuid' },
        amountMinor: { type: 'integer', minimum: 1 },
      },
    },
  })
  request(
    @CurrentUser() a: AuthenticatedUser,
    @Param('ref') ref: string,
    @Body() b: unknown,
  ): Promise<RefundView> {
    return this.refund.request(a.id, ref, parse(refundInput, b));
  }
  @Post(':ref/reconcile')
  @RequireAdminPermissions(AdminPermission.PAYMENTS_RECONCILE)
  @HttpCode(200)
  async reconcile(
    @CurrentUser() a: AuthenticatedUser,
    @Param('ref') ref: string,
  ): Promise<AdminPaymentView> {
    await this.reconciliation.reconcile(ref, a.id);
    return this.payments.detail(ref);
  }
}
