import { randomUUID } from 'node:crypto';
import { TestingModule, Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { StorageService } from '../src/common/storage/storage.service';
import { InferenceClient, InferenceError } from '../src/modules/scans/inference.client';
import { ScanWorker } from '../src/modules/scans/scan-worker';

describe('Scan processing leases in PostgreSQL', () => {
  let module: TestingModule, db: PrismaService, worker: ScanWorker, owner: string;
  const predict = jest.fn<
    ReturnType<InferenceClient['predict']>,
    Parameters<InferenceClient['predict']>
  >();
  const result = { kind: 'simulation', model_version: 'mock-v1' } as const;
  beforeAll(async () => {
    if (new URL(process.env.TEST_DATABASE_URL ?? '').pathname !== '/naillix_test')
      throw Error('Expected isolated database');
    module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(InferenceClient)
      .useValue({ predict })
      .overrideProvider(StorageService)
      .useValue({ readScanImage: () => Promise.resolve(Buffer.from('synthetic')) })
      .compile();
    db = module.get(PrismaService);
    worker = module.get(ScanWorker);
    owner = (
      await db.user.create({
        data: {
          email: randomUUID() + '@naillix.test',
          fullName: 'Synthetic worker',
          role: 'patient',
        },
      })
    ).id;
  });
  beforeEach(() => {
    predict.mockReset().mockResolvedValue(result);
  });
  afterAll(async () => {
    if (owner) {
      await db.nailScan.deleteMany({ where: { patientId: owner } });
      await db.user.delete({ where: { id: owner } });
    }
    await module?.close();
  });
  async function scan(): Promise<{ id: string }> {
    return db.nailScan.create({
      data: {
        patientId: owner,
        processingState: 'queued',
        images: { create: { imageUrl: 'scans/' + owner + '/example.png' } },
      },
    });
  }
  it('recovers a crashed attempt after lease expiry, only one concurrent worker can commit', async () => {
    const { id } = await scan();
    await db.nailScan.update({
      where: { id },
      data: { processingState: 'processing', attempt: 1, leaseUntil: new Date(Date.now() - 1000) },
    });
    await Promise.all([worker.process(id), worker.process(id)]);
    expect(predict).toHaveBeenCalledTimes(1);
    expect(await db.nailScan.findUnique({ where: { id } })).toMatchObject({
      processingState: 'completed',
      attempt: 2,
      leaseUntil: null,
    });
  });
  it('rejects an invalid job identifier before claiming work', async () => {
    const { id } = await scan();
    await expect(worker.process('')).rejects.toThrow('identifier');
    expect(await db.nailScan.findUnique({ where: { id } })).toMatchObject({
      processingState: 'queued',
      attempt: 0,
    });
    expect(predict).not.toHaveBeenCalled();
  });
  it('discards an in-flight result after soft deletion', async () => {
    const { id } = await scan();
    predict.mockImplementationOnce(async () => {
      await db.nailScan.update({ where: { id }, data: { deletedAt: new Date() } });
      return result;
    });
    await worker.process(id);
    await worker.process(id);
    expect(predict).toHaveBeenCalledTimes(1);
    expect((await db.nailScan.findUniqueOrThrow({ where: { id } })).aiRawResponse).toBeNull();
  });
  it('rejects a non-retryable photo error without partial results', async () => {
    const { id } = await scan();
    predict.mockRejectedValueOnce(new InferenceError('RETAKE_PHOTO', false));
    await worker.process(id);
    expect(await db.nailScan.findUnique({ where: { id } })).toMatchObject({
      processingState: 'failed',
      attempt: 1,
      aiRawResponse: null,
      failureCode: 'RETAKE_PHOTO',
    });
  });
  it('records a terminal failure after exhausting attempts', async () => {
    const { id } = await scan();
    predict.mockRejectedValue(new Error('internal detail'));
    await expect(worker.process(id)).rejects.toThrow('Transient');
    await expect(worker.process(id)).rejects.toThrow('Transient');
    await worker.process(id);
    expect(await db.nailScan.findUnique({ where: { id } })).toMatchObject({
      processingState: 'failed',
      attempt: 3,
      failureCode: 'SERVICE_UNAVAILABLE',
    });
  });
});
