import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateScanReviewDto, DoctorPendingScansQuery } from './scan.dto';
import {
  ScanReviewsService,
  type DoctorPendingScansPage,
  type SubmitScanReviewResult,
} from './scan-reviews.service';

@ApiTags('Doctor Scan Reviews')
@ApiBearerAuth('jwt-access')
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({ description: 'Verified doctor with active Naillix Pro required' })
@Roles('doctor')
@Controller('doctors/me/scans')
export class DoctorScanReviewsController {
  constructor(private readonly scanReviews: ScanReviewsService) {}

  @Get('pending')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'List completed patient scans linked to the authenticated verified Pro doctor for clinical review',
  })
  @ApiOkResponse({ description: 'Paginated doctor scan review queue' })
  listPending(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: DoctorPendingScansQuery,
  ): Promise<DoctorPendingScansPage> {
    return this.scanReviews.listPendingForDoctor(actor, query);
  }

  @Post(':scanId/review')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Submit a standalone doctor clinical review or photo retake request with documented Figma retake reason tags',
  })
  @ApiCreatedResponse({ description: 'Scan review recorded and review status updated' })
  @ApiBadRequestResponse({ description: 'Invalid review payload or undocumented retake reason' })
  @ApiNotFoundResponse({ description: 'Unknown, deleted, or out-of-scope scan' })
  @ApiConflictResponse({ description: 'Scan is not in completed state' })
  submitReview(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('scanId', ParseUUIDPipe) scanId: string,
    @Body() dto: CreateScanReviewDto,
  ): Promise<SubmitScanReviewResult> {
    return this.scanReviews.submitReview(actor, scanId, dto);
  }
}
