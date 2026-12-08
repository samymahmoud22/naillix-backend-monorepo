import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { DoctorDocumentType, UserRole } from '@prisma/client';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { SessionClientMeta } from '../auth/token-session.service';
import { DoctorVerificationService } from './doctor-verification.service';
import {
  DoctorVerificationStatusResponseDto,
  UploadVerificationDocumentDto,
  VerificationDocumentDownloadDto,
  VerificationDocumentMetadataDto,
  VerificationDocumentUploadResponseDto,
  VerificationHistoryEntryDto,
} from './dto/verification.dto';

const MAX_DOC_MULTER_BYTES = 10 * 1024 * 1024; // Hard safety ceiling matching configured limit default

@ApiTags('Doctor Verification')
@ApiBearerAuth('jwt-access')
@Roles(UserRole.doctor)
@Controller('doctors/me')
export class DoctorVerificationController {
  constructor(private readonly verificationService: DoctorVerificationService) {}

  @Get('verification')
  @ApiOperation({
    summary:
      'Get authenticated doctor verification application status, missing requirements, documents, and audit history',
  })
  @ApiOkResponse({ type: DoctorVerificationStatusResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Doctor role required' })
  async getMyVerificationStatus(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<DoctorVerificationStatusResponseDto> {
    return this.verificationService.getMyVerificationStatus(user);
  }

  @Get('verification/history')
  @ApiOperation({
    summary: 'Get authenticated doctor verification audit history timeline',
  })
  @ApiOkResponse({ type: [VerificationHistoryEntryDto] })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Doctor role required' })
  async getMyVerificationHistory(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<VerificationHistoryEntryDto[]> {
    return this.verificationService.getMyVerificationHistory(user);
  }

  @Get('documents')
  @ApiOperation({
    summary: 'List metadata of verification documents uploaded by the authenticated doctor',
  })
  @ApiOkResponse({ type: [VerificationDocumentMetadataDto] })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Doctor role required' })
  async listMyDocuments(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<VerificationDocumentMetadataDto[]> {
    return this.verificationService.listMyDocuments(user);
  }

  @Post('documents')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_DOC_MULTER_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['docType', 'file'],
      properties: {
        docType: {
          type: 'string',
          enum: Object.values(DoctorDocumentType),
          description: 'medical_license | national_id | specialty_certificate',
        },
        file: {
          type: 'string',
          format: 'binary',
          description:
            'PDF, JPEG, or PNG document (max 10 MB). Magic bytes and PDF structure validated server-side.',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'Upload or safely replace a private verification document (magic-byte & PDF structure validated, EXIF stripped for images)',
  })
  @ApiOkResponse({ type: VerificationDocumentUploadResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid file content, MIME spoofing, or oversized upload',
  })
  @ApiConflictResponse({ description: 'Verified credentials cannot be modified directly' })
  @ApiForbiddenResponse({ description: 'Doctor role required or account suspended' })
  async uploadDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UploadVerificationDocumentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: Request,
  ): Promise<VerificationDocumentUploadResponseDto> {
    return this.verificationService.uploadMyDocument(
      user,
      dto.docType,
      file,
      this.extractMeta(req),
    );
  }

  @Get('documents/:docType/download')
  @ApiParam({ name: 'docType', enum: DoctorDocumentType })
  @ApiOperation({
    summary:
      'Generate short-lived presigned attachment download URL for authenticated doctor own document',
  })
  @ApiOkResponse({ type: VerificationDocumentDownloadDto })
  @ApiNotFoundResponse({ description: 'Document not uploaded' })
  async downloadMyDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Param('docType', new ParseEnumPipe(DoctorDocumentType)) docType: DoctorDocumentType,
    @Req() req: Request,
  ): Promise<VerificationDocumentDownloadDto> {
    return this.verificationService.getMyDocumentDownloadUrl(user, docType, this.extractMeta(req));
  }

  @Post('verification/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Submit complete doctor verification application (requires specialty, degree, university, license number & all 3 documents)',
  })
  @ApiOkResponse({ type: DoctorVerificationStatusResponseDto })
  @ApiBadRequestResponse({ description: 'Incomplete profile fields or missing required documents' })
  @ApiConflictResponse({ description: 'Duplicate submission or invalid current status' })
  async submitApplication(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<DoctorVerificationStatusResponseDto> {
    return this.verificationService.submitApplication(user, this.extractMeta(req));
  }

  @Post('verification/resubmit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Resubmit doctor verification application after addressing changes_requested or rejected feedback',
  })
  @ApiOkResponse({ type: DoctorVerificationStatusResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid status transition or unreplaced rejected documents remain',
  })
  @ApiConflictResponse({ description: 'Already verified or concurrent update' })
  async resubmitApplication(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<DoctorVerificationStatusResponseDto> {
    return this.verificationService.resubmitApplication(user, this.extractMeta(req));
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
