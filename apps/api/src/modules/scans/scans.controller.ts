import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuthRateLimit } from '../../common/decorators/auth-rate-limit.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ScanHistoryQuery, ScanInput, symptoms } from './scan.dto';
import { ScansService, type ScanSummary, type ScanHistory, type ScanDetail } from './scans.service';
import { ScanReviewsService, type ScanReviewsHistoryResponse } from './scan-reviews.service';

const upload = FilesInterceptor('images', 10, {
  limits: { files: 10, fileSize: 10 * 1024 * 1024, fields: 10, fieldSize: 8192, parts: 20 },
});
const photos: SchemaObject = {
  type: 'array',
  maxItems: 10,
  items: { type: 'string', format: 'binary' },
  description:
    'JPEG or PNG, up to 10 MiB and 40 MP each. Server policy limits mobile scans to 3 and web scans to 10.',
};
const fields: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    processingState: {
      type: 'string',
      enum: ['draft', 'queued', 'processing', 'completed', 'failed'],
    },
    createdAt: { type: 'string', format: 'date-time' },
    processedAt: { type: 'string', format: 'date-time', nullable: true },
    failureCode: { type: 'string', nullable: true },
    aiStatus: { type: 'string', nullable: true },
    reviewStatus: { type: 'string' },
  },
};
const imageResult: SchemaObject = {
  type: 'object',
  properties: {
    imageId: { type: 'string', format: 'uuid' },
    result: {
      oneOf: [
        {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['inconclusive'] },
            model_version: { type: 'string' },
            reason: { type: 'string', enum: ['ambiguous_scores'] },
          },
        },
        {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['screening'] },
            model_version: { type: 'string' },
            label: { type: 'string' },
            score: { type: 'number', minimum: 0, maximum: 1 },
          },
        },
        {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['simulation'] },
            model_version: { type: 'string' },
          },
        },
      ],
    },
  },
};
@ApiTags('Scans')
@ApiBearerAuth('jwt-access')
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({ description: 'Role or report entitlement required' })
@ApiNotFoundResponse({ description: 'Unknown, deleted or inaccessible scan' })
@ApiBadRequestResponse({ description: 'Invalid UUID, image, policy limit or input' })
@ApiConflictResponse({ description: 'Duplicate submission, invalid state or report unavailable' })
@ApiPayloadTooLargeResponse({ description: 'Multipart upload exceeds the size limit' })
@Roles('patient')
@Controller('scans')
export class ScansController {
  constructor(
    private readonly scans: ScansService,
    private readonly scanReviews: ScanReviewsService,
  ) {}
  @Post()
  @UseInterceptors(upload)
  @AuthRateLimit({ keyPrefix: 'scan-create' })
  @ApiOperation({
    summary:
      'Create a draft or queue a complete multipart scan. Upload one image per images field.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated UUID scoped to the patient',
  })
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        images: photos,
        symptoms: { type: 'array', items: { type: 'string', enum: symptoms } },
        geneticDiagnosisFlag: { type: 'string', enum: ['yes', 'no', 'not_sure'] },
        patientNote: { type: 'string', maxLength: 2000 },
      },
    },
  })
  @ApiCreatedResponse({ schema: fields })
  async create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() input: ScanInput,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Headers('idempotency-key') key: string,
  ): Promise<ScanSummary> {
    return this.scans.create(
      actor,
      input,
      files ?? [],
      await new ParseUUIDPipe().transform(key, { type: 'custom' }),
    );
  }
  @Post(':id/images')
  @UseInterceptors(upload)
  @AuthRateLimit({ keyPrefix: 'scan-upload' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['images'], properties: { images: photos } } })
  @ApiCreatedResponse({
    schema: { type: 'object', properties: { imageCount: { type: 'integer' } } },
  })
  upload(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles() files: Express.Multer.File[],
  ): Promise<{ imageCount: number }> {
    return this.scans.upload(actor, id, files ?? []);
  }
  @Post(':id/submit')
  @HttpCode(202)
  @ApiAcceptedResponse({ schema: fields, description: 'Poll scan details for processing state' })
  submit(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ScanSummary> {
    return this.scans.submit(actor, id);
  }
  @Get()
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        items: { type: 'array', items: fields },
        page: { type: 'integer' },
        limit: { type: 'integer' },
        total: { type: 'integer' },
      },
    },
  })
  history(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ScanHistoryQuery,
  ): Promise<ScanHistory> {
    return this.scans.history(actor, query);
  }
  @Get(':id')
  @Roles('patient', 'doctor')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Owner or explicitly linked verified Pro doctor. Full report requires entitlement for the patient.',
  })
  @ApiOkResponse({
    schema: {
      ...fields,
      properties: {
        ...fields.properties,
        source: { type: 'string', nullable: true, enum: ['screening', 'simulation'] },
        preview: {
          type: 'object',
          nullable: true,
          properties: {
            imageCount: { type: 'integer' },
            modelVersion: { type: 'string' },
            clinicalInterpretation: { type: 'string' },
          },
        },
        fullAccess: { type: 'boolean' },
        report: {
          type: 'object',
          nullable: true,
          properties: { images: { type: 'array', items: imageResult } },
        },
        images: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              url: { type: 'string', format: 'uri', nullable: true },
              dimensions: {
                type: 'object',
                nullable: true,
                properties: { width: { type: 'integer' }, height: { type: 'integer' } },
              },
            },
          },
        },
        patientNote: { type: 'string', nullable: true },
        symptoms: { type: 'array', items: { type: 'string' } },
        geneticDiagnosisFlag: { type: 'string' },
        doctorReviews: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              assessmentText: { type: 'string', nullable: true },
              actionType: { type: 'string' },
              retakeReasons: { type: 'array', items: { type: 'string' } },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
        },
        disclaimer: { type: 'string' },
      },
    },
  })
  detail(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ScanDetail> {
    return this.scans.detail(actor, id);
  }
  @Get(':id/reviews')
  @Roles('patient', 'doctor')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Retrieve chronological doctor scan review and photo retake history for an authorized patient or linked verified Pro doctor',
  })
  @ApiOkResponse({ description: 'Ordered scan review history' })
  reviews(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ScanReviewsHistoryResponse> {
    return this.scanReviews.listReviewsForScan(actor, id);
  }
  @Get(':id/pdf')
  @Header('Cache-Control', 'private, no-store')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async pdf(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    return new StreamableFile(await this.scans.pdf(actor, id), {
      type: 'application/pdf',
      disposition: 'attachment; filename="screening-report.pdf"',
    });
  }
  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Removed from history under the soft-delete policy' })
  remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.scans.remove(actor, id);
  }
}
