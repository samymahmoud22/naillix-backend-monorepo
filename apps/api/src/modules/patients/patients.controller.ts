import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { SessionClientMeta } from '../auth/token-session.service';
import {
  AvatarUploadResponseDto,
  PatientProfileResponseDto,
  UpdatePatientProfileDto,
} from './dto/patients.dto';
import { PatientsService } from './patients.service';

const MAX_AVATAR_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

@ApiTags('Patients')
@ApiBearerAuth('jwt-access')
@Roles(UserRole.patient)
@Controller('patients')
export class PatientsController {
  constructor(private readonly patientsService: PatientsService) {}

  @Get('me')
  @ApiOperation({
    summary:
      'Get authenticated patient profile, medical history, completion state, and summary counts',
  })
  @ApiOkResponse({ type: PatientProfileResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Patient role required' })
  async getMyProfile(@CurrentUser() user: AuthenticatedUser): Promise<PatientProfileResponseDto> {
    return this.patientsService.getMyProfile(user);
  }

  @Put('me')
  @ApiOperation({
    summary:
      'Update authenticated patient medical profile (dateOfBirth, gender, allergies, conditions, medications, notes)',
  })
  @ApiOkResponse({ type: PatientProfileResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid medical fields or disallowed non-whitelisted properties',
  })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Patient role required' })
  async updateMyProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdatePatientProfileDto,
    @Req() req: Request,
  ): Promise<PatientProfileResponseDto> {
    return this.patientsService.updateMyProfile(user, dto, this.extractMeta(req));
  }

  @Post('me/avatar')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_AVATAR_UPLOAD_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description:
            'JPEG, PNG, or WebP image (max 10 MB). EXIF metadata is stripped automatically.',
        },
      },
    },
  })
  @ApiOperation({
    summary:
      'Upload patient avatar to private S3/MinIO storage (magic-byte validated, EXIF stripped, returns short-lived presigned URL)',
  })
  @ApiOkResponse({ type: AvatarUploadResponseDto })
  @ApiBadRequestResponse({ description: 'Missing, oversized, invalid, or corrupted image file' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Patient role required' })
  async uploadAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: Request,
  ): Promise<AvatarUploadResponseDto> {
    return this.patientsService.uploadAvatar(user, file, this.extractMeta(req));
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
