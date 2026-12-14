import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AdminAuditService } from './admin-audit.service';
import { RequireRecentMfa } from './recent-mfa.guard';
import {
  AdminPermission,
  AdminPermissionsGuard,
  RequireAdminPermissions,
} from './admin-permissions';
import { AdminExportPaymentsQueryDto, AdminListAuditLogsQueryDto } from './dto/admin.dto';

@ApiTags('Admin Audit & Exports')
@ApiBearerAuth('jwt-access')
@ApiForbiddenResponse({ description: 'Insufficient administrative permission' })
@Roles(UserRole.admin)
@UseGuards(AdminPermissionsGuard)
@Controller('admin')
export class AdminAuditController {
  constructor(private readonly auditService: AdminAuditService) {}

  @Get('audit-logs')
  @RequireAdminPermissions(AdminPermission.AUDIT_READ)
  @ApiOperation({
    summary: 'Cursor-paginated sanitized immutable audit log viewer (read-only)',
  })
  listAuditLogs(@Query() query: AdminListAuditLogsQueryDto) {
    return this.auditService.listAuditLogs(query);
  }

  @Get('audit-logs/:id')
  @RequireAdminPermissions(AdminPermission.AUDIT_READ)
  @ApiOperation({ summary: 'Retrieve sanitized audit log detail (access is itself audited)' })
  getAuditLogDetail(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.auditService.getAuditLogDetail(admin, id, req.ip);
  }

  @Get('exports/payments.csv')
  @RequireRecentMfa()
  @RequireAdminPermissions(AdminPermission.EXPORTS_FINANCIAL)
  @ApiProduces('text/csv')
  @ApiOperation({
    summary:
      'Export bounded formula-injection-safe payments CSV (audited; excludes card tokens & IBANs)',
  })
  async exportPaymentsCsv(
    @CurrentUser() admin: AuthenticatedUser,
    @Query() query: AdminExportPaymentsQueryDto,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.auditService.exportPaymentsCsv(admin, query, req.ip);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(result.csv);
  }

  @Get('exports/patients.csv')
  @RequireAdminPermissions(AdminPermission.EXPORTS_OPERATIONAL)
  @ApiProduces('text/csv')
  @ApiOperation({
    summary:
      'Export bounded formula-injection-safe non-clinical patient summary CSV (audited; excludes PHI)',
  })
  async exportPatientsCsv(
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.auditService.exportPatientsSummaryCsv(admin, req.ip);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(result.csv);
  }
}
