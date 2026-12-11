import {
  applyDecorators,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiOkResponse,
  ApiUnauthorizedResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiConsumes,
  ApiNoContentResponse,
  ApiProperty,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequireVerifiedDoctor } from '../../common/decorators/verified-doctor.decorator';
import { RequireActiveSubscription } from '../../common/decorators/active-subscription.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ConsultationsService } from './consultations.service';
import { VideoService } from './video.service';
import {
  ClinicalNotes,
  DeclineVisit,
  EmptyCommand,
  NotesView,
  RatingInput,
  RatingView,
  VideoCredentials,
  VisitState,
} from './consultation.dto';
const clinician = (): MethodDecorator =>
  applyDecorators(
    Roles('doctor'),
    RequireVerifiedDoctor(),
    RequireActiveSubscription('naillix_pro'),
  );
class AttendanceEvent {
  @ApiProperty() event!: string;
  @ApiProperty({ type: String, nullable: true }) participant!: string | null;
  @ApiProperty({ format: 'date-time' }) occurredAt!: string;
}
@ApiTags('Consultation care')
@ApiBearerAuth('jwt-access')
@ApiUnauthorizedResponse({ description: 'Active signed-in account required' })
@ApiForbiddenResponse({
  description: 'Verified payment and eligible doctor required for clinical actions',
})
@ApiNotFoundResponse({ description: 'Missing or unrelated consultation or record' })
@ApiConflictResponse({
  description: 'State transition, time window, or existing final record conflicts',
})
@Roles('patient', 'doctor')
@Controller('consultations/:id')
export class ConsultationsController {
  constructor(
    private readonly visits: ConsultationsService,
    private readonly video: VideoService,
  ) {}
  @Post('accept')
  @clinician()
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept a paid pending visit' })
  @ApiOkResponse({ type: VisitState })
  accept(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _body: EmptyCommand,
  ): Promise<VisitState> {
    void _body; // Validate the empty command with the global whitelist.
    return this.visits.change(actor, id, 'accept');
  }
  @Post('decline')
  @clinician()
  @HttpCode(200)
  @ApiOperation({ summary: 'Decline a paid pending visit and record the reason' })
  @ApiOkResponse({ type: VisitState })
  decline(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DeclineVisit,
  ): Promise<VisitState> {
    return this.visits.change(actor, id, 'decline', body.reason);
  }
  @Post('start')
  @clinician()
  @HttpCode(200)
  @ApiOperation({ summary: 'Start an assigned scheduled visit during its booked interval' })
  @ApiOkResponse({ type: VisitState })
  start(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _body: EmptyCommand,
  ): Promise<VisitState> {
    void _body; // Validate the empty command with the global whitelist.
    return this.visits.change(actor, id, 'start');
  }
  @Post('notes')
  @clinician()
  @HttpCode(200)
  @ApiOperation({ summary: 'Finalize patient-visible notes and complete the started visit once' })
  @ApiOkResponse({ type: VisitState })
  complete(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ClinicalNotes,
  ): Promise<VisitState> {
    return this.visits.change(actor, id, 'complete', body);
  }
  @Get('notes')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: NotesView })
  @ApiOperation({
    summary: 'Read the final notes for an owned or assigned visit. Access is audited.',
  })
  notes(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotesView> {
    return this.visits.notes(actor, id);
  }
  @Post('rating')
  @Roles('patient')
  @HttpCode(200)
  @ApiOkResponse({ type: RatingView })
  @ApiOperation({ summary: 'Rate an owned completed paid consultation once' })
  rate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RatingInput,
  ): Promise<RatingView> {
    return this.visits.rate(actor, id, body);
  }
  @Get('rating')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: RatingView })
  @ApiOperation({ summary: 'Read an owned or assigned consultation rating' })
  rating(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RatingView> {
    return this.visits.rating(actor, id);
  }
  @Post('video-token')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @ApiOkResponse({ type: VideoCredentials })
  @ApiServiceUnavailableResponse({ description: 'Video provider unconfigured or unavailable' })
  @ApiOperation({
    summary:
      'Single-use credential for the assigned doctor or patient from five minutes before start through the booked end',
  })
  token(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _body: EmptyCommand,
  ): Promise<VideoCredentials> {
    void _body; // Validate the empty command with the global whitelist.
    return this.video.token(actor, id);
  }
  @Get('attendance')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({ type: [AttendanceEvent] })
  @ApiOperation({ summary: 'Provider-observed participant arrivals and departures for the visit' })
  async attendance(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AttendanceEvent[]> {
    await this.visits.owned(this.visits.db, id, actor);
    const rows = await this.visits.db.auditLog.findMany({
      where: {
        targetType: 'consultation',
        targetId: id,
        action: { in: ['video.participant_joined', 'video.participant_left'] },
      },
      select: { action: true, metadata: true },
    });
    return rows
      .map((r) => {
        const m = r.metadata as { participant: string; occurredAt: string };
        return { event: r.action, participant: m.participant, occurredAt: m.occurredAt };
      })
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.event.localeCompare(b.event));
  }
}
@ApiTags('Video provider callbacks')
@Controller('video')
@Public()
export class VideoCallbacksController {
  constructor(private readonly video: VideoService) {}
  @Post('webhook')
  @HttpCode(204)
  @ApiConsumes('application/webhook+json')
  @ApiOperation({
    summary: 'LiveKit signed raw webhook with payload digest and durable event deduplication',
  })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse()
  async webhook(@Req() req: Request, @Headers('authorization') auth: string): Promise<void> {
    if (!Buffer.isBuffer(req.body)) throw new UnsupportedMediaTypeException();
    await this.video.webhook(req.body, auth);
  }
  @Post('admit')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse()
  @ApiOperation({
    summary: 'Signaling gateway admission. Atomically consumes one short-lived bearer credential.',
  })
  admit(@Headers('authorization') auth: string): Promise<void> {
    return this.video.admit(auth?.replace(/^Bearer /i, '') ?? '');
  }
}
