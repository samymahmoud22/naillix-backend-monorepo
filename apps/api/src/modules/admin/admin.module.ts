import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminAuditController } from './admin-audit.controller';
import { AdminAuditService } from './admin-audit.service';
import { AdminDashboardController } from './admin-dashboard.controller';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminInvitationsService } from './admin-invitations.service';
import { AdminMfaController } from './admin-mfa.controller';
import { AdminMfaService } from './admin-mfa.service';
import { AdminOperationsController } from './admin-operations.controller';
import { AdminOperationsService } from './admin-operations.service';
import { AdminPermissionsGuard, AdminPermissionsService } from './admin-permissions';
import { AdminRolesController } from './admin-roles.controller';
import { AdminRolesService } from './admin-roles.service';
import { AdminSystemHealthService } from './admin-system-health.service';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';
import { RecentMfaGuard } from './recent-mfa.guard';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [
    AdminDashboardController,
    AdminRolesController,
    AdminUsersController,
    AdminOperationsController,
    AdminAuditController,
    AdminMfaController,
  ],
  providers: [
    AdminPermissionsService,
    AdminPermissionsGuard,
    AdminMfaService,
    RecentMfaGuard,
    AdminDashboardService,
    AdminRolesService,
    AdminInvitationsService,
    AdminUsersService,
    AdminOperationsService,
    AdminAuditService,
    AdminSystemHealthService,
  ],
  exports: [AdminPermissionsService, AdminPermissionsGuard, AdminMfaService, RecentMfaGuard],
})
export class AdminModule {}
