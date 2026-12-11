import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { EnvConfig } from '../../common/config/env.validation';

export const outcome = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('screening'),
      model_version: z.literal('border95-70c1decfd5ae'),
      label: z.enum([
        'Acral_Lentiginous_Melanoma',
        'blue_finger',
        'clubbing',
        'Healthy_Nail',
        'Onychogryphosis',
        'pitting',
      ]),
      score: z.number().finite().min(0).max(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal('inconclusive'),
      model_version: z.literal('border95-70c1decfd5ae'),
      reason: z.literal('ambiguous_scores'),
    })
    .strict(),
  z.object({ kind: z.literal('simulation'), model_version: z.literal('mock-v1') }).strict(),
]);
export const reportSchema = z
  .object({
    images: z
      .array(z.object({ imageId: z.string().uuid(), result: outcome }).strict())
      .min(1)
      .max(10),
  })
  .strict();
export class InferenceError extends Error {
  constructor(
    readonly code: 'RETAKE_PHOTO' | 'SERVICE_UNAVAILABLE' | 'INVALID_RESPONSE',
    readonly retryable: boolean,
  ) {
    super(code);
  }
}
@Injectable()
export class InferenceClient {
  constructor(private readonly config: ConfigService<EnvConfig, true>) {}
  async predict(
    bytes: Uint8Array,
    correlation: string,
    jobSignal: AbortSignal,
  ): Promise<z.infer<typeof outcome>> {
    const key = this.config.get('AI_SERVICE_API_KEY', { infer: true });
    if (!key) throw new InferenceError('SERVICE_UNAVAILABLE', false);
    const signal = AbortSignal.any([
      jobSignal,
      AbortSignal.timeout(this.config.get('AI_SERVICE_TIMEOUT_MS', { infer: true })),
    ]);
    const res = await fetch(
      new URL('/internal/inference', this.config.get('AI_SERVICE_URL', { infer: true })),
      {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: {
          'content-type': 'application/octet-stream',
          'x-internal-api-key': key,
          'x-request-id': correlation,
        },
        body: Buffer.from(bytes),
      },
    );
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status === 422 || res.status === 413) throw new InferenceError('RETAKE_PHOTO', false);
      throw new InferenceError('SERVICE_UNAVAILABLE', res.status >= 500 || res.status === 429);
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new InferenceError('INVALID_RESPONSE', false);
    }
    const parsed = z
      .object({ correlation_id: z.literal(correlation), result: outcome })
      .strict()
      .safeParse(body);
    if (
      !parsed.success ||
      (parsed.data.result.kind === 'simulation' && this.config.get('NODE_ENV') === 'production')
    ) {
      throw new InferenceError('INVALID_RESPONSE', false);
    }
    return parsed.data.result;
  }
}
