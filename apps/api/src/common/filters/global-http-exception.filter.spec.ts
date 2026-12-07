import { ArgumentsHost, BadRequestException } from '@nestjs/common';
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
