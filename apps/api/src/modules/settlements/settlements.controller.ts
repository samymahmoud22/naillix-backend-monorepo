import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Header,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminPermission, RequireAdminPermissions } from '../admin/admin-permissions';
import { RequireRecentMfa } from '../admin/recent-mfa.guard';
import { RequireActiveSubscription } from '../../common/decorators/active-subscription.decorator';
import { RequireVerifiedDoctor } from '../../common/decorators/verified-doctor.decorator';
import { AuthRateLimit } from '../../common/decorators/auth-rate-limit.decorator';
import { BankService } from './bank.service';
import { AdminSettlements } from './admin-settlements.service';
import { FinancePermissions, type Actor } from './settlement-policy';
import { DoctorEarnings, FinancialReporting } from './financial-reporting';
import {
  BankInput,
  BankView,
  Overview,
  Summary,
  EntryView,
  EntryQuery,
  Batches,
  SettlementView,
  AdminQuery,
  StatusView,
  History,
  IssueView,
  AuditView,
} from './settlement.dto';
import { EmptyCommand } from '../consultations/consultation.dto';
@ApiTags('Doctor earnings')
@ApiBearerAuth('jwt-access')
@ApiBadRequestResponse({ description: 'Invalid filter or bank input' })
@ApiForbiddenResponse({ description: 'Verified doctor with active Pro required' })
@ApiNotFoundResponse({ description: 'Unknown owned settlement' })
@Roles('doctor')
@RequireActiveSubscription('naillix_pro_')
@RequireVerifiedDoctor()
@Controller('doctors/me')
export class EarningsController {
  constructor(
    private earnings: DoctorEarnings,
    private reports: FinancialReporting,
    private bank: BankService,
  ) {}
  @Get('earnings')
  @ApiOkResponse({
    type: Summary,
    description: 'EGP decimal strings. Available for allocation only.',
  })
  summary(@CurrentUser() a: Actor, @Query() q: Overview): Promise<Summary> {
    return this.earnings.summary(a.id, q);
  }
  @Get('payments')
  @ApiOkResponse({ type: [EntryView] })
  history(@CurrentUser() a: Actor, @Query() q: EntryQuery): Promise<EntryView[]> {
    return this.earnings.history(a.id, q);
  }
  @Get('settlements')
  @ApiOkResponse({ type: [SettlementView] })
  list(@CurrentUser() a: Actor, @Query() q: Batches): Promise<SettlementView[]> {
    return this.reports.list(q, a.id);
  }
  @Get('settlements/:id')
  @ApiOkResponse({ type: SettlementView })
  detail(@CurrentUser() a: Actor, @Param('id', ParseUUIDPipe) id: string): Promise<SettlementView> {
    return this.reports.detail(id, a.id);
  }
  @Get('bank')
  @ApiOkResponse({ type: BankView })
  read(@CurrentUser() a: Actor): Promise<BankView> {
    return this.bank.read(a.id);
  }
  @Put('bank')
  @ApiOkResponse({ type: BankView })
  @ApiConflictResponse({ description: 'Outstanding settlement' })
  @ApiServiceUnavailableResponse({ description: 'Encryption key unavailable' })
  @AuthRateLimit({ keyPrefix: 'bank-change', limit: 5, windowSec: 60 })
  change(@CurrentUser() a: Actor, @Body() b: BankInput): Promise<BankView> {
    return this.bank.change(a.id, b);
  }
}
@ApiTags('Settlement administration')
@ApiBearerAuth('jwt-access')
@ApiForbiddenResponse({ description: 'Administrator with explicit financial grant required' })
@ApiConflictResponse({ description: 'Transition or financial evidence conflict' })
@ApiNotFoundResponse({ description: 'Unknown settlement' })
@ApiBadRequestResponse({ description: 'Invalid fields' })
@Roles('admin')
@Controller('admin/settlements')
export class SettlementAdminController {
  constructor(
    private auth: FinancePermissions,
    private reports: FinancialReporting,
    private earnings: DoctorEarnings,
    private service: AdminSettlements,
  ) {}
  @Get()
  @RequireAdminPermissions(AdminPermission.SETTLEMENTS_READ)
  @ApiOkResponse({ type: [SettlementView] })
  list(@CurrentUser() a: Actor, @Query() q: AdminQuery): Promise<SettlementView[]> {
    this.auth.require(a, 'REVIEWERS');
    return this.reports.list(q);
  }
  @Get('report')
  @RequireAdminPermissions(AdminPermission.SETTLEMENTS_READ)
  @ApiOkResponse({ type: Summary })
  report(@CurrentUser() a: Actor, @Query() q: Overview): Promise<Summary> {
    this.auth.require(a, 'REVIEWERS');
    return this.earnings.summary(undefined, q);
  }
  @Get('issues')
  @RequireAdminPermissions(AdminPermission.SETTLEMENTS_READ)
  @ApiOkResponse({ type: [IssueView] })
  issues(@CurrentUser() a: Actor, @Query() q: History): Promise<IssueView[]> {
    this.auth.require(a, 'REVIEWERS');
    return this.reports.issues(q);
  }
  @Get('audit')
  @RequireAdminPermissions(AdminPermission.SETTLEMENTS_READ)
  @ApiOkResponse({ type: [AuditView] })
  audit(@CurrentUser() a: Actor, @Query() q: History): Promise<AuditView[]> {
    this.auth.require(a, 'REVIEWERS');
    return this.reports.audit(q);
  }
  @Get('export')
  @RequireAdminPermissions(AdminPermission.EXPORTS_FINANCIAL)
  @ApiProduces('text/csv')
  @ApiOkResponse({ type: String })
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="settlements.csv"')
  csv(@CurrentUser() a: Actor, @Query() q: AdminQuery): Promise<string> {
    this.auth.require(a, 'REVIEWERS');
    return this.reports.csv(a.id, q);
  }
  @Get(':id')
  @RequireAdminPermissions(AdminPermission.SETTLEMENTS_READ)
  @ApiOkResponse({ type: SettlementView })
  detail(@CurrentUser() a: Actor, @Param('id', ParseUUIDPipe) id: string): Promise<SettlementView> {
    this.auth.require(a, 'REVIEWERS');
    return this.reports.detail(id);
  }
  @Post(':id/approve')
  @RequireRecentMfa()
  @RequireAdminPermissions(AdminPermission.SETTLEMENTS_APPROVE)
  @ApiCreatedResponse({ type: StatusView })
  async approve(
    @CurrentUser() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _input: EmptyCommand,
  ): Promise<StatusView> {
    void _input;
    return { status: await this.service.decide(a, id, 'approved') };
  }
  @Post(':id/review')
  @RequireAdminPermissions(AdminPermission.SETTLEMENTS_APPROVE)
  @ApiCreatedResponse({ type: StatusView })
  async review(
    @CurrentUser() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _input: EmptyCommand,
  ): Promise<StatusView> {
    void _input;
    return { status: await this.service.decide(a, id, 'review') };
  }
  @Post(':id/payout')
  @RequireRecentMfa()
  @RequireAdminPermissions(AdminPermission.SETTLEMENTS_EXECUTE)
  @ApiCreatedResponse({ type: StatusView })
  @ApiServiceUnavailableResponse({
    description: 'PENDING_PROVIDER_CONFIGURATION. External transfers disabled.',
  })
  async pay(
    @CurrentUser() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _input: EmptyCommand,
  ): Promise<StatusView> {
    void _input;
    return { status: await this.service.payout(a, id) };
  }
}
