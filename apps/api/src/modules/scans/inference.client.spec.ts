import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../common/config/env.validation';
import { InferenceClient } from './inference.client';

const id = 'b65c5e2e-aa47-46e6-9b16-450ed3067017';
const mock = { kind: 'simulation', model_version: 'mock-v1' };
const predict = (
  env = 'test',
  signal = new AbortController().signal,
): ReturnType<InferenceClient['predict']> =>
  new InferenceClient(
    new ConfigService<EnvConfig, true>({
      NODE_ENV: env,
      AI_SERVICE_URL: 'http://localhost:8000',
      AI_SERVICE_API_KEY: 'synthetic',
      AI_SERVICE_TIMEOUT_MS: 1000,
    }),
  ).predict(Buffer.from('synthetic'), id, signal);
describe('Inference contract', () => {
  afterEach(() => jest.restoreAllMocks());
  it('rejects simulation in production', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(Response.json({ correlation_id: id, result: mock }));
    await expect(predict('production')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      retryable: false,
    });
  });
  it.each([
    { correlation_id: 'wrong', result: mock },
    { correlation_id: id, result: { ...mock, diagnosis: 'invented' } },
    { correlation_id: id, result: { kind: 'screening', model_version: 'x', label: 'x', score: 4 } },
  ])('rejects an invalid or unrelated response', async (body) => {
    jest.spyOn(global, 'fetch').mockResolvedValue(Response.json(body));
    await expect(predict()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it.each([
    [422, false],
    [401, false],
    [503, true],
    [429, true],
  ] as const)('classifies HTTP %d', async (status, retryable) => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status }));
    await expect(predict()).rejects.toMatchObject({ retryable });
  });
  it('bounds an unresponsive service with the job deadline', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () => reject(new Error('timeout'))),
          ),
      );
    await expect(predict('test', AbortSignal.timeout(10))).rejects.toThrow('timeout');
  });
});
