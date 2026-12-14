import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AdminPermission,
  AdminPermissionsGuard,
  RequireAdminPermissions,
} from './admin-permissions';
import { AdminUsersService } from './admin-users.service';
import { RequireRecentMfa } from './recent-mfa.guard';
import { AdminAccountStatusMutationDto, AdminListPatientsQueryDto } from './dto/admin.dto';

@ApiTags('Admin Users & Accounts')
@ApiBearerAuth('jwt-access')
@ApiForbiddenResponse({ description: 'Insufficient administrative permission' })
@Roles(UserRole.admin)
@UseGuards(AdminPermissionsGuard)
@Controller('admin')
export class AdminUsersController {
  constructor(private readonly usersService: AdminUsersService) {}

  @Get('patients')
  @RequireAdminPermissions(AdminPermission.PATIENTS_READ)
  @ApiOperation({
    summary: 'List, search, and filter patients (non-clinical administrative fields only)',
  })
  listPatients(@Query() query: AdminListPatientsQueryDto) {
    return this.usersService.listPatients(query);
  }

  @Get('patients/:id')
  @RequireAdminPermissions(AdminPermission.PATIENTS_READ)
  @ApiOperation({
    summary:
      'Retrieve administrative patient summary (excludes medical images, AI reports, clinical notes, and private chat)',
  })
  getPatientDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.getPatientDetail(id);
  }

  @Post('accounts/:id/suspend')
  @RequireRecentMfa()
  @HttpCode(HttpStatus.OK)
  @RequireAdminPermissions(AdminPermission.ACCOUNTS_SUSPEND)
  @ApiOperation({
    summary:
      'Suspend an account, revoke active sessions & device tokens, preserve clinical/financial records, and flag open obligations for review',
  })
  suspendAccount(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminAccountStatusMutationDto,
    @Req() req: Request,
  ) {
    return this.usersService.suspendAccount(admin, id, dto.reason, req.ip);
  }

  @Post('accounts/:id/reactivate')
  @RequireRecentMfa()
  @HttpCode(HttpStatus.OK)
  @RequireAdminPermissions(AdminPermission.ACCOUNTS_SUSPEND)
  @ApiOperation({ summary: 'Reactivate a suspended account with an audited reason' })
  reactivateAccount(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminAccountStatusMutationDto,
    @Req() req: Request,
  ) {
    return this.usersService.reactivateAccount(admin, id, dto.reason, req.ip);
  }

  @Get('accounts/:id/status-history')
  @RequireAdminPermissions(AdminPermission.ACCOUNTS_SUSPEND)
  @ApiOperation({ summary: 'Retrieve immutable suspension/reactivation history for an account' })
  getAccountStatusHistory(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.getAccountStatusHistory(id);
  }
}
