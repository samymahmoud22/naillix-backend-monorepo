import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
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
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { SessionClientMeta } from '../auth/token-session.service';
import { AvatarUploadResponseDto } from '../patients/dto/patients.dto';
import { DoctorsService } from './doctors.service';
import {
  AvailabilitySlotResponseDto,
  DoctorOwnProfileResponseDto,
  ListDoctorsQueryDto,
  PaginatedDoctorsResponseDto,
  PublicDoctorDetailDto,
  UpdateDoctorAvailabilityDto,
  UpdateDoctorProfileDto,
} from './dto/doctors.dto';

const MAX_AVATAR_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

@ApiTags('Doctors')
@ApiBearerAuth('jwt-access')
@Controller('doctors')
export class DoctorsController {
  constructor(private readonly doctorsService: DoctorsService) {}

  // --------------------------------------------------------------------------
  // Doctor Self-Service Routes (Registered before :id parameter route)
  // --------------------------------------------------------------------------

  @Roles(UserRole.doctor)
  @Get('me')
  @ApiOperation({
    summary:
      'Get authenticated doctor professional profile, verification state, stats, and availability',
  })
  @ApiOkResponse({ type: DoctorOwnProfileResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Doctor role required' })
  async getMyProfile(@CurrentUser() user: AuthenticatedUser): Promise<DoctorOwnProfileResponseDto> {
    return this.doctorsService.getMyProfile(user);
  }

  @Roles(UserRole.doctor)
  @Put('me')
  @ApiOperation({
    summary:
      'Update authenticated doctor professional/clinic profile & configurable fees (cannot alter verification/ratings/payouts)',
  })
  @ApiOkResponse({ type: DoctorOwnProfileResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid input or forbidden protected field modification' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Doctor role required' })
  async updateMyProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateDoctorProfileDto,
    @Req() req: Request,
  ): Promise<DoctorOwnProfileResponseDto> {
    return this.doctorsService.updateMyProfile(user, dto, this.extractMeta(req));
  }

  @Roles(UserRole.doctor)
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
      'Upload doctor avatar to private S3/MinIO storage (magic-byte validated, EXIF stripped, returns presigned URL)',
  })
  @ApiOkResponse({ type: AvatarUploadResponseDto })
  @ApiBadRequestResponse({ description: 'Missing, oversized, invalid, or corrupted image file' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Doctor role required' })
  async uploadAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: Request,
  ): Promise<AvatarUploadResponseDto> {
    return this.doctorsService.uploadAvatar(user, file, this.extractMeta(req));
  }

  @Roles(UserRole.doctor)
  @Get('me/availability')
  @ApiOperation({ summary: 'Get authenticated doctor weekly recurring availability schedule' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        timezone: { type: 'string', example: 'Africa/Cairo' },
        slots: {
          type: 'array',
          items: { $ref: '#/components/schemas/AvailabilitySlotResponseDto' },
        },
      },
    },
  })
  async getMyAvailability(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ timezone: string; slots: AvailabilitySlotResponseDto[] }> {
    return this.doctorsService.getMyAvailability(user);
  }

  @Roles(UserRole.doctor)
  @Put('me/availability')
  @ApiOperation({
    summary:
      'Replace doctor weekly recurring availability schedule (validates time ranges, overlaps, duplicates, and IANA timezone)',
  })
  @ApiBadRequestResponse({
    description: 'Invalid range, overlapping/duplicate slots, or invalid IANA timezone',
  })
  async updateMyAvailability(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateDoctorAvailabilityDto,
    @Req() req: Request,
  ): Promise<{ timezone: string; slots: AvailabilitySlotResponseDto[] }> {
    return this.doctorsService.updateMyAvailability(user, dto, this.extractMeta(req));
  }

  // --------------------------------------------------------------------------
  // Authenticated Doctor Discovery Directory (Patients / Doctors / Admins)
  // --------------------------------------------------------------------------

  @Get()
  @ApiOperation({
    summary:
      'Search & filter verified, active, Naillix Pro-subscribed doctors (excludes unverified/suspended/unsubscribed doctors)',
  })
  @ApiOkResponse({ type: PaginatedDoctorsResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async listPublicDirectory(
    @Query() query: ListDoctorsQueryDto,
  ): Promise<PaginatedDoctorsResponseDto> {
    return this.doctorsService.listPublicDirectory(query);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Get verified doctor public profile, fees, clinic info, availability, and anonymized recent reviews',
  })
  @ApiOkResponse({ type: PublicDoctorDetailDto })
  @ApiNotFoundResponse({ description: 'Doctor not found or not currently eligible for discovery' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async getPublicDoctorById(
    @Param('id', ParseUUIDPipe) doctorId: string,
  ): Promise<PublicDoctorDetailDto> {
    return this.doctorsService.getPublicDoctorById(doctorId);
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
