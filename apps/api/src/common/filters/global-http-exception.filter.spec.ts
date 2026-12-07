import { ArgumentsHost, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorResponsePayload, GlobalHttpExceptionFilter } from './global-http-exception.filter';

describe('GlobalHttpExceptionFilter', () => {
  const createMockHost = (
    url = '/api/v1/test',
    requestId = 'req-test-123',
  ): {
    host: ArgumentsHost;
    getStatus: () => number;
    getBody: () => ErrorResponsePayload;
  } => {
    let capturedStatus = 0;
    let capturedBody!: ErrorResponsePayload;

    const response = {
      status: jest.fn().mockImplementation((code: number) => {
        capturedStatus = code;
        return response;
      }),
      json: jest.fn().mockImplementation((payload: ErrorResponsePayload) => {
        capturedBody = payload;
        return response;
      }),
    };

    const request = {
      method: 'GET',
      url,
      originalUrl: url,
      id: requestId,
      headers: {},
    };

    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost;

    return {
      host,
      getStatus: () => capturedStatus,
      getBody: () => capturedBody,
    };
  };

  it('normalizes ValidationPipe array errors into structured 400 payload', () => {
    const filter = new GlobalHttpExceptionFilter();
    const { host, getStatus, getBody } = createMockHost('/api/v1/health?bad=1');

    filter.catch(
      new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: ['property bad should not exist'],
      }),
      host,
    );

    expect(getStatus()).toBe(400);
    const body = getBody();
    expect(body.statusCode).toBe(400);
    expect(body.errorCode).toBe('BAD_REQUEST');
    expect(body.message).toBe('Request validation failed');
    expect(body.details).toEqual(['property bad should not exist']);
    expect(body.requestId).toBe('req-test-123');
    expect(body.path).toBe('/api/v1/health?bad=1');
  });

  it('maps Prisma P2002 unique violations to 409 RESOURCE_CONFLICT without leaking SQL', () => {
    const filter = new GlobalHttpExceptionFilter();
    const { host, getStatus, getBody } = createMockHost('/api/v1/consultations');

    const prismaUniqueErr = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`doctor_id`,`scheduled_at`)',
      {
        code: 'P2002',
        clientVersion: '6.5.0',
      },
    );

    filter.catch(prismaUniqueErr, host);

    expect(getStatus()).toBe(409);
    const body = getBody();
    expect(body.statusCode).toBe(409);
    expect(body.errorCode).toBe('RESOURCE_CONFLICT');
    expect(body.message).not.toContain('doctor_id');
  });

  it('maps Prisma P2025 missing record errors to 404 RESOURCE_NOT_FOUND', () => {
    const filter = new GlobalHttpExceptionFilter();
    const { host, getStatus, getBody } = createMockHost('/api/v1/scans/missing');

    const prismaNotFoundErr = new Prisma.PrismaClientKnownRequestError('Record not found', {
      code: 'P2025',
      clientVersion: '6.5.0',
    });

    filter.catch(prismaNotFoundErr, host);

    expect(getStatus()).toBe(404);
    expect(getBody().errorCode).toBe('RESOURCE_NOT_FOUND');
  });

  it('masks unexpected non-HTTP errors as 500 without leaking internals', () => {
    const filter = new GlobalHttpExceptionFilter();
    const { host, getStatus, getBody } = createMockHost('/api/v1/crash');

    filter.catch(new Error('Sensitive DB connection string leaked'), host);

    expect(getStatus()).toBe(500);
    const body = getBody();
    expect(body.statusCode).toBe(500);
    expect(body.errorCode).toBe('INTERNAL_SERVER_ERROR');
    expect(body.message).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('Sensitive DB');
  });
});
