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
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminPermission, RequireAdminPermissions } from '../admin/admin-permissions';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { SessionClientMeta } from '../auth/token-session.service';
import { DoctorVerificationService } from './doctor-verification.service';
import {
  AdminListVerificationApplicationsQueryDto,
  AdminPaginatedVerificationApplicationsDto,
  AdminVerificationApplicationDetailDto,
  AdminVerifyDoctorDto,
  VerificationDocumentDownloadDto,
  VerificationHistoryEntryDto,
} from './dto/verification.dto';

@ApiTags('Admin Verification')
@ApiBearerAuth('jwt-access')
@Roles(UserRole.admin)
@Controller('admin/doctors')
export class AdminVerificationController {
  constructor(private readonly verificationService: DoctorVerificationService) {}

  @Get()
  @RequireAdminPermissions(AdminPermission.DOCTORS_READ)
  @ApiOperation({
    summary:
      'List and filter doctor verification applications with search and pagination (Admin only)',
  })
  @ApiOkResponse({ type: AdminPaginatedVerificationApplicationsDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  async listApplications(
    @CurrentUser() admin: AuthenticatedUser,
    @Query() query: AdminListVerificationApplicationsQueryDto,
  ): Promise<AdminPaginatedVerificationApplicationsDto> {
    return this.verificationService.adminListApplications(admin, query);
  }

  @Get(':id')
  @RequireAdminPermissions(AdminPermission.VERIFICATION_READ)
  @ApiOperation({
    summary:
      'Retrieve detailed doctor verification application & submitted document metadata (Admin only)',
  })
  @ApiOkResponse({ type: AdminVerificationApplicationDetailDto })
  @ApiNotFoundResponse({ description: 'Doctor application not found' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  async getApplicationDetail(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) doctorId: string,
  ): Promise<AdminVerificationApplicationDetailDto> {
    return this.verificationService.adminGetApplicationDetail(admin, doctorId);
  }

  @Get(':id/verification-history')
  @RequireAdminPermissions(AdminPermission.VERIFICATION_READ)
  @ApiOperation({
    summary: 'Retrieve doctor verification audit history timeline (Admin only)',
  })
  @ApiOkResponse({ type: [VerificationHistoryEntryDto] })
  @ApiNotFoundResponse({ description: 'Doctor application not found' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  async getVerificationHistory(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) doctorId: string,
  ): Promise<VerificationHistoryEntryDto[]> {
    return this.verificationService.adminGetVerificationHistory(admin, doctorId);
  }

  @Get(':id/documents/:documentId/download')
  @RequireAdminPermissions(AdminPermission.VERIFICATION_DOCUMENTS_READ)
  @ApiOperation({
    summary:
      'Generate short-lived presigned attachment URL for admin review of a submitted verification document (audited)',
  })
  @ApiOkResponse({ type: VerificationDocumentDownloadDto })
  @ApiNotFoundResponse({ description: 'Verification document not found' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  async downloadDoctorDocument(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) doctorId: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Req() req: Request,
  ): Promise<VerificationDocumentDownloadDto> {
    return this.verificationService.adminGetDocumentDownloadUrl(
      admin,
      doctorId,
      documentId,
      this.extractMeta(req),
    );
  }

  @Post(':id/verify')
  @RequireAdminPermissions(AdminPermission.VERIFICATION_DECIDE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Review a submitted doctor verification application (approve, request_changes, or reject with reason)',
  })
  @ApiOkResponse({ type: AdminVerificationApplicationDetailDto })
  @ApiBadRequestResponse({
    description: 'Incomplete application, missing rejection reason, or invalid transition',
  })
  @ApiConflictResponse({
    description: 'Concurrent conflicting review decision or application already verified',
  })
  @ApiNotFoundResponse({ description: 'Doctor application not found' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  async verifyApplication(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) doctorId: string,
    @Body() dto: AdminVerifyDoctorDto,
    @Req() req: Request,
  ): Promise<AdminVerificationApplicationDetailDto> {
    return this.verificationService.adminReviewApplication(
      admin,
      doctorId,
      dto,
      this.extractMeta(req),
    );
  }

  private extractMeta(req: Request): SessionClientMeta {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      typeof forwarded === 'string' && forwarded.trim().length > 0
        ? forwarded.split(',')[0].trim()
        : req.ip || req.socket.remoteAddress;

    const uaHeader = req.headers['user-agent'];
    const userAgent = typeof uaHeader === 'string' ? uaHeader : undefined;

    return { ipAddress, userAgent };
  }
}
