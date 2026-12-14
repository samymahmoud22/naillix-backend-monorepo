import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminDashboardService } from './admin-dashboard.service';
import {
  AdminPermission,
  AdminPermissionsGuard,
  RequireAdminPermissions,
} from './admin-permissions';
import {
  AdminDashboardMetricsDto,
  AdminDateRangeQueryDto,
  AdminFinancialDashboardDto,
} from './dto/admin.dto';

@ApiTags('Admin Dashboard')
@ApiBearerAuth('jwt-access')
@ApiForbiddenResponse({ description: 'Insufficient administrative permission' })
@Roles(UserRole.admin)
@UseGuards(AdminPermissionsGuard)
@Controller('admin/dashboard')
export class AdminDashboardController {
  constructor(private readonly dashboardService: AdminDashboardService) {}

  @Get()
  @RequireAdminPermissions(AdminPermission.DASHBOARD_READ)
  @ApiOperation({ summary: 'Retrieve operational platform dashboard metrics (bounded date range)' })
  @ApiOkResponse({ type: AdminDashboardMetricsDto })
  getOperationalMetrics(@Query() query: AdminDateRangeQueryDto): Promise<AdminDashboardMetricsDto> {
    return this.dashboardService.getOperationalMetrics(query);
  }

  @Get('financial')
  @RequireAdminPermissions(AdminPermission.DASHBOARD_FINANCIAL)
  @ApiOperation({
    summary:
      'Retrieve authoritative verified financial dashboard statistics (separate financial permission required)',
  })
  @ApiOkResponse({ type: AdminFinancialDashboardDto })
  getFinancialMetrics(@Query() query: AdminDateRangeQueryDto): Promise<AdminFinancialDashboardDto> {
    return this.dashboardService.getFinancialMetrics(query);
  }
}
