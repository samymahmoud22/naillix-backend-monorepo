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
import { AuthRateLimit } from '../../common/decorators/auth-rate-limit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AdminInvitationsService } from './admin-invitations.service';
import {
  AdminPermission,
  AdminPermissionsGuard,
  RequireAdminPermissions,
} from './admin-permissions';
import { AdminRolesService } from './admin-roles.service';
import { RequireRecentMfa } from './recent-mfa.guard';
import {
  AcceptAdminInvitationDto,
  AssignAdminRoleDto,
  CreateAdminInvitationDto,
  ListInvitationsQueryDto,
  RevokeAdminRoleDto,
} from './dto/admin.dto';

@ApiTags('Admin Roles & Invitations')
@Controller('admin')
export class AdminRolesController {
  constructor(
    private readonly rolesService: AdminRolesService,
    private readonly invitationsService: AdminInvitationsService,
  ) {}

  @Get('roles')
  @ApiBearerAuth('jwt-access')
  @ApiForbiddenResponse({ description: 'Insufficient administrative permission' })
  @Roles(UserRole.admin)
  @UseGuards(AdminPermissionsGuard)
  @RequireAdminPermissions(AdminPermission.ROLES_MANAGE)
  @ApiOperation({ summary: 'List system administrative roles and granular permissions' })
  listRoles() {
    return this.rolesService.listRoles();
  }

  @Get('roles/me')
  @ApiBearerAuth('jwt-access')
  @Roles(UserRole.admin)
  @ApiOperation({
    summary: 'Inspect the authenticated administrator effective roles & permissions',
  })
  getMyAccess(@CurrentUser() admin: AuthenticatedUser) {
    return this.rolesService.getMyAccess(admin);
  }

  @Post('roles/assign')
  @RequireRecentMfa()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('jwt-access')
  @ApiForbiddenResponse({
    description: 'Insufficient administrative permission or delegation scope',
  })
  @Roles(UserRole.admin)
  @UseGuards(AdminPermissionsGuard)
  @RequireAdminPermissions(AdminPermission.ROLES_MANAGE)
  @ApiOperation({ summary: 'Assign an administrative role to another active administrator' })
  assignRole(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: AssignAdminRoleDto,
    @Req() req: Request,
  ) {
    return this.rolesService.assignRole(admin, dto.userId, dto.roleCode, req.ip);
  }

  @Post('roles/revoke')
  @RequireRecentMfa()
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('jwt-access')
  @ApiForbiddenResponse({ description: 'Insufficient administrative permission' })
  @Roles(UserRole.admin)
  @UseGuards(AdminPermissionsGuard)
  @RequireAdminPermissions(AdminPermission.ROLES_MANAGE)
  @ApiOperation({
    summary: 'Revoke an administrative role assignment (enforced immediately on next request)',
  })
  revokeRole(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: RevokeAdminRoleDto,
    @Req() req: Request,
  ) {
    return this.rolesService.revokeRole(admin, dto.userId, dto.roleCode, req.ip);
  }

  @Get('roles/history')
  @ApiBearerAuth('jwt-access')
  @ApiForbiddenResponse({ description: 'Insufficient administrative permission' })
  @Roles(UserRole.admin)
  @UseGuards(AdminPermissionsGuard)
  @RequireAdminPermissions(AdminPermission.ROLES_MANAGE)
  @ApiOperation({ summary: 'Retrieve administrative role assignment and revocation history' })
  getRoleHistory(@Query('userId') userId?: string) {
    return this.rolesService.getAccessHistory(userId);
  }

  @Post('invitations')
  @RequireRecentMfa()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('jwt-access')
  @ApiForbiddenResponse({
    description: 'Insufficient administrative permission or delegation scope',
  })
  @Roles(UserRole.admin)
  @UseGuards(AdminPermissionsGuard)
  @RequireAdminPermissions(AdminPermission.INVITATIONS_MANAGE)
  @ApiOperation({
    summary:
      'Create a single-use administrator or doctor invitation (token sent via email, never password)',
  })
  createInvitation(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: CreateAdminInvitationDto,
    @Req() req: Request,
  ) {
    return this.invitationsService.createInvitation(admin, dto, req.ip);
  }

  @Get('invitations')
  @ApiBearerAuth('jwt-access')
  @ApiForbiddenResponse({ description: 'Insufficient administrative permission' })
  @Roles(UserRole.admin)
  @UseGuards(AdminPermissionsGuard)
  @RequireAdminPermissions(AdminPermission.INVITATIONS_MANAGE)
  @ApiOperation({ summary: 'List administrative and doctor invitations' })
  listInvitations(@Query() query: ListInvitationsQueryDto) {
    return this.invitationsService.listInvitations(query);
  }

  @Post('invitations/:id/revoke')
  @RequireRecentMfa()
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('jwt-access')
  @ApiForbiddenResponse({ description: 'Insufficient administrative permission' })
  @Roles(UserRole.admin)
  @UseGuards(AdminPermissionsGuard)
  @RequireAdminPermissions(AdminPermission.INVITATIONS_MANAGE)
  @ApiOperation({ summary: 'Revoke a pending invitation' })
  revokeInvitation(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.invitationsService.revokeInvitation(admin, id, req.ip);
  }

  @Public()
  @Post('invitations/accept')
  @HttpCode(HttpStatus.CREATED)
  @AuthRateLimit({ keyPrefix: 'admin-inv-accept', limit: 15, windowSec: 60 })
  @ApiOperation({
    summary: 'Accept a single-use admin or doctor invitation and set your own password',
  })
  acceptInvitation(@Body() dto: AcceptAdminInvitationDto, @Req() req: Request) {
    return this.invitationsService.acceptInvitation(dto, req.ip);
  }
}
