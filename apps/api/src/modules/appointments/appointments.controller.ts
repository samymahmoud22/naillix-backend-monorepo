import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { BookingCalendar } from './booking-calendar';
import { AppointmentsService } from './appointments.service';
import {
  AppointmentDetail,
  AppointmentFilters,
  AppointmentPage,
  AvailabilityDto,
  BookingReceipt,
  CancelAppointment,
  CancelReceipt,
  CreateAppointment,
  MoveAppointment,
  MoveReceipt,
  SlotQuery,
} from './appointments.dto';

@ApiTags('Appointments')
@ApiBearerAuth('jwt-access')
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({ description: 'Role or account ineligible' })
@ApiNotFoundResponse({
  description: 'Appointment, linked scan or eligible doctor unavailable to this actor',
})
@ApiBadRequestResponse({ description: 'Invalid time, input or protected field' })
@ApiConflictResponse({
  description: 'Occupied slot, stale revision, reused key or invalid transition',
})
@Roles('patient', 'doctor')
@Controller()
export class AppointmentsController {
  constructor(
    private readonly service: AppointmentsService,
    private readonly calendar: BookingCalendar,
  ) {}
  @Get('doctors/:id/slots')
  @Roles('patient')
  @ApiOkResponse({ type: AvailabilityDto })
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Available UTC slots for one doctor-local calendar day' })
  slots(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: SlotQuery,
  ): Promise<AvailabilityDto> {
    return this.calendar.list(actor, id, query);
  }
  @Post('consultations')
  @Roles('patient')
  @ApiCreatedResponse({ type: BookingReceipt })
  @ApiOkResponse({ type: BookingReceipt, description: 'Replay of the same patient request' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Patient-scoped UUID; a changed request with this key conflicts',
  })
  @ApiOperation({
    summary:
      'Create an unpaid 15-minute hold at the server fee. Payment confirmation requires a future integration.',
  })
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() input: CreateAppointment,
    @Headers('idempotency-key') key: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BookingReceipt> {
    const receipt = await this.service.create(
      actor,
      input,
      await new ParseUUIDPipe().transform(key, { type: 'custom' }),
    );
    res.status(receipt.replayed ? 200 : 201);
    return receipt;
  }
  @Get('consultations')
  @ApiOkResponse({ type: AppointmentPage })
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Participant history; today uses the account timezone' })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: AppointmentFilters,
  ): Promise<AppointmentPage> {
    return this.service.history(actor, q);
  }
  @Get('consultations/:id')
  @ApiOkResponse({ type: AppointmentDetail })
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Own or assigned appointment details, current status and revision' })
  detail(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AppointmentDetail> {
    return this.service.detail(actor, id);
  }
  @Post('consultations/:id/reschedule')
  @Roles('patient')
  @HttpCode(200)
  @ApiOkResponse({ type: MoveReceipt })
  @ApiOperation({
    summary: 'Atomically move an owned future video or clinic appointment at zero additional fee',
  })
  move(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: MoveAppointment,
  ): Promise<MoveReceipt> {
    return this.service.move(actor, id, input);
  }
  @Post('consultations/:id/cancel')
  @HttpCode(200)
  @ApiOkResponse({ type: CancelReceipt })
  @ApiOperation({
    summary:
      'Cancel an owned or assigned active future appointment. Records the cancellation window for later refund policy.',
  })
  cancel(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: CancelAppointment,
  ): Promise<CancelReceipt> {
    return this.service.cancel(actor, id, input);
  }
}
