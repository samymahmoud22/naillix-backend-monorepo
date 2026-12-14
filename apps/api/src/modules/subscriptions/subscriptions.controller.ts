import { Body, Controller, Get, Post, Patch, Put, Param, Query } from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiBadRequestResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminPermission, RequireAdminPermissions } from '../admin/admin-permissions';
import { Public } from '../../common/decorators/public.decorator';
import { AuthRateLimit } from '../../common/decorators/auth-rate-limit.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CheckoutResponse } from '../payments/payment-responses';
import {
  PlanFilter,
  PageDto,
  PurchaseDto,
  RenewDto,
  CancelDto,
  PaymentMethodDto,
  PlanUpdate,
  PlanView,
  PeriodView,
  MembershipView,
} from './subscription.dto';
import { PlansService } from './plans.service';
import { LifecycleService } from './lifecycle.service';
import { SubscriptionCheckoutService } from './subscription-checkout.service';
@ApiTags('Plans')
@Public()
@Controller({ path: 'plans', version: '1' })
export class PlansController {
  constructor(private plans: PlansService) {}
  @Get() @ApiOkResponse({ type: [PlanView] }) list(@Query() q: PlanFilter): Promise<PlanView[]> {
    return this.plans.list(q);
  }
  @Get(':code') @ApiOkResponse({ type: PlanView }) detail(
    @Param('code') code: string,
  ): Promise<PlanView> {
    return this.plans.get(code);
  }
}
@ApiTags('Subscriptions')
@ApiBearerAuth('jwt-access')
@Roles('patient', 'doctor')
@Controller({ path: 'subscriptions', version: '1' })
@ApiBadRequestResponse({ description: 'Invalid request fields' })
@ApiConflictResponse({ description: 'Price unconfirmed, pending checkout or incompatible period' })
@ApiNotFoundResponse({ description: 'Unknown plan or owned resource' })
@ApiForbiddenResponse({ description: 'Incompatible role' })
export class SubscriptionsController {
  constructor(
    private life: LifecycleService,
    private checkout: SubscriptionCheckoutService,
  ) {}
  @Get('me') @ApiOkResponse({ type: MembershipView }) current(
    @CurrentUser() a: AuthenticatedUser,
  ): Promise<MembershipView> {
    return this.life.current(a);
  }
  @Get('history') @ApiOkResponse({ type: [PeriodView] }) history(
    @CurrentUser() a: AuthenticatedUser,
    @Query() q: PageDto,
  ): Promise<PeriodView[]> {
    return this.life.history(a.id, q);
  }
  @Post('checkout')
  @AuthRateLimit({ keyPrefix: 'pay-subscription', limit: 40 })
  @ApiCreatedResponse({ type: CheckoutResponse })
  purchase(@CurrentUser() a: AuthenticatedUser, @Body() i: PurchaseDto): Promise<CheckoutResponse> {
    return this.checkout.checkout(a, i);
  }
  @Post('renew')
  @AuthRateLimit({ keyPrefix: 'pay-renewal', limit: 40 })
  @ApiCreatedResponse({ type: CheckoutResponse })
  renew(@CurrentUser() a: AuthenticatedUser, @Body() i: RenewDto): Promise<CheckoutResponse> {
    return this.checkout.checkout(a, i);
  }
  @Post('cancel') @ApiCreatedResponse({ type: PeriodView }) cancel(
    @CurrentUser() a: AuthenticatedUser,
    @Body() i: CancelDto,
  ): Promise<PeriodView> {
    return this.life.cancel(a.id, i);
  }
  @Put('me/payment-method') @ApiOkResponse({ type: PeriodView }) method(
    @CurrentUser() a: AuthenticatedUser,
    @Body() i: PaymentMethodDto,
  ): Promise<PeriodView> {
    return this.life.method(a.id, i.paymentMethodId);
  }
}
@ApiTags('Plan administration')
@ApiBearerAuth('jwt-access')
@Roles('admin')
@Controller({ path: 'admin/plans', version: '1' })
export class PlanAdminController {
  constructor(private plans: PlansService) {}
  @Get()
  @RequireAdminPermissions(AdminPermission.SUBSCRIPTIONS_READ)
  @ApiOkResponse({ type: [PlanView] })
  list(@CurrentUser() a: AuthenticatedUser, @Query() q: PlanFilter): Promise<PlanView[]> {
    return this.plans.list(q, a);
  }
  @Patch(':code')
  @RequireAdminPermissions(AdminPermission.PLANS_MANAGE)
  @ApiOkResponse({ type: PlanView })
  update(
    @CurrentUser() a: AuthenticatedUser,
    @Param('code') code: string,
    @Body() i: PlanUpdate,
  ): Promise<PlanView> {
    return this.plans.update(a, code, i);
  }
}
