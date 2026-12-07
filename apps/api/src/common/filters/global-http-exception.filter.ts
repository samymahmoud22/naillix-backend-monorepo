import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { REQUEST_ID_HEADER } from '../logger/logger.module';

export interface ErrorResponsePayload {
  statusCode: number;
  errorCode: string;
  message: string;
  details?: string[];
  timestamp: string;
  path: string;
  requestId: string;
}

@Catch()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalHttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { id?: string | number }>();

    const statusCode =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    const { errorCode, message, details } = this.extractErrorMetadata(exception, statusCode);
    const headerReqId = request.headers[REQUEST_ID_HEADER];
    const requestId =
      request.id !== undefined
        ? String(request.id)
        : typeof headerReqId === 'string'
          ? headerReqId
          : 'unknown';

    if (statusCode >= 500) {
      this.logger.error(
        `Unhandled exception on ${request.method} ${request.url} [requestId=${requestId}]`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    const payload: ErrorResponsePayload = {
      statusCode,
      errorCode,
      message,
      ...(details && details.length > 0 ? { details } : {}),
      timestamp: new Date().toISOString(),
      path: request.originalUrl || request.url,
      requestId,
    };

    response.status(statusCode).json(payload);
  }

  private extractErrorMetadata(
    exception: unknown,
    statusCode: number,
  ): { errorCode: string; message: string; details?: string[] } {
    const defaultErrorCode = HttpStatus[statusCode] ?? 'INTERNAL_SERVER_ERROR';

    if (!(exception instanceof HttpException)) {
      return {
        errorCode: 'INTERNAL_SERVER_ERROR',
        message: 'Internal server error',
      };
    }

    const res = exception.getResponse();
    if (typeof res === 'string') {
      return { errorCode: defaultErrorCode, message: res };
    }

    if (typeof res === 'object' && res !== null) {
      const body = res as Record<string, unknown>;
      const rawError = typeof body.error === 'string' ? body.error : defaultErrorCode;
      const errorCode = rawError.toUpperCase().replace(/[^A-Z0-9]+/g, '_');

      if (Array.isArray(body.message)) {
        const details = body.message.map((item) => String(item));
        return {
          errorCode,
          message: 'Request validation failed',
          details,
        };
      }

      if (typeof body.message === 'string') {
        return { errorCode, message: body.message };
      }
    }

    return {
      errorCode: defaultErrorCode,
      message: exception.message || 'Unexpected error',
    };
  }
}
