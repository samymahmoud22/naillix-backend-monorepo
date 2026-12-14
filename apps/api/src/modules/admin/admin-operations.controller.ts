import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminOperationsService } from './admin-operations.service';
import {
  AdminPermission,
  AdminPermissionsGuard,
  RequireAdminPermissions,
} from './admin-permissions';
import { AdminSystemHealthService } from './admin-system-health.service';
import {
  AdminListAppointmentsQueryDto,
  AdminListScansOpsQueryDto,
  AdminListSubscriptionsQueryDto,
} from './dto/admin.dto';

@ApiTags('Admin Operations & System Health')
@ApiBearerAuth('jwt-access')
@ApiForbiddenResponse({ description: 'Insufficient administrative permission' })
@Roles(UserRole.admin)
@UseGuards(AdminPermissionsGuard)
@Controller('admin')
export class AdminOperationsController {
  constructor(
    private readonly opsService: AdminOperationsService,
    private readonly healthService: AdminSystemHealthService,
  ) {}

  @Get('appointments')
  @RequireAdminPermissions(AdminPermission.APPOINTMENTS_READ)
  @ApiOperation({ summary: 'List and filter appointments (operational scheduling metadata only)' })
  listAppointments(@Query() query: AdminListAppointmentsQueryDto) {
    return this.opsService.listAppointments(query);
  }

  @Get('consultations/:id')
  @RequireAdminPermissions(AdminPermission.CONSULTATIONS_READ)
  @ApiOperation({
    summary:
      'Retrieve operational consultation detail (excludes clinical note contents and LiveKit video tokens)',
  })
  getConsultationDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.opsService.getConsultationOperationalDetail(id);
  }

  @Get('scans')
  @RequireAdminPermissions(AdminPermission.SCANS_OPS_READ)
  @ApiOperation({
    summary:
      'List AI scan operational processing metadata (excludes patient nail images and medical predictions)',
  })
  listScansOperational(@Query() query: AdminListScansOpsQueryDto) {
    return this.opsService.listScansOperational(query);
  }

  @Get('subscriptions')
  @RequireAdminPermissions(AdminPermission.SUBSCRIPTIONS_READ)
  @ApiOperation({ summary: 'List and filter user subscriptions and plan confirmation flags' })
  listSubscriptions(@Query() query: AdminListSubscriptionsQueryDto) {
    return this.opsService.listSubscriptions(query);
  }

  @Get('system/health')
  @RequireAdminPermissions(AdminPermission.SYSTEM_HEALTH_READ)
  @ApiOperation({
    summary:
      'Restricted administrative operational status (excludes secrets and connection strings)',
  })
  getSystemHealth() {
    return this.healthService.getOperationalStatus();
  }

  @Get('jobs')
  @RequireAdminPermissions(AdminPermission.JOBS_READ)
  @ApiOperation({ summary: 'Read-only background queue and reconciliation failure summary' })
  getJobsSummary() {
    return this.opsService.getJobsSummary();
  }
}
