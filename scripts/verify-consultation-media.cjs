// Run from the repository root after building the API. All identities and tracks are synthetic.
const { randomBytes, randomUUID } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { resolve } = require('node:path');
if (
  new URL(process.env.TEST_DATABASE_URL).pathname !== '/naillix_test' ||
  new URL(process.env.TEST_REDIS_URL).pathname === new URL(process.env.REDIS_URL).pathname ||
  process.env.TEST_S3_BUCKET === process.env.S3_BUCKET
)
  throw Error('Isolated test services required');
Object.assign(process.env, {
  NODE_ENV: 'test',
  NAILLIX_API_PORT: '17983',
  LIVEKIT_API_KEY: 'test' + randomBytes(8).toString('hex'),
  LIVEKIT_API_SECRET: randomBytes(32).toString('hex'),
  LIVEKIT_API_URL: 'http://127.0.0.1:17980',
  LIVEKIT_WS_URL: 'ws://127.0.0.1:17984',
  VIDEO_PROVIDER: 'livekit',
});
const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('../apps/api/dist/app.module');
const { configureApp } = require('../apps/api/dist/app.setup');
const { PrismaService } = require('../apps/api/dist/common/prisma/prisma.service');
const { TokenSessionService } = require('../apps/api/dist/modules/auth/token-session.service');
const project = 'naillix-p09-' + randomBytes(4).toString('hex');
function compose(...args) {
  execFileSync('docker', ['compose', '-p', project, '-f', 'docker-compose.video.yml', ...args], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}
async function main() {
  const ids = [];
  let app, db, planId, visitId;
  try {
    compose('up', '-d');
    app = await NestFactory.create(AppModule, { logger: false });
    configureApp(app);
    await app.listen(17983, '127.0.0.1');
    db = app.get(PrismaService);
    const participants = [];
    for (const role of ['doctor', 'patient']) {
      const u = await db.user.create({
        data: {
          role,
          fullName: 'Synthetic media participant',
          email: randomUUID() + '@naillix.test',
          emailVerifiedAt: new Date(),
        },
      });
      ids.push(u.id);
      participants.push(
        (await app.get(TokenSessionService).createSessionAndTokens(u, false, {})).accessToken,
      );
    }
    await db.doctorProfile.create({
      data: { userId: ids[0], specialty: 'Synthetic', verificationStatus: 'verified' },
    });
    const plan = await db.plan.create({
      data: {
        code: 'naillix_pro_' + randomBytes(4).toString('hex'),
        nameAr: 'Synthetic',
        nameEn: 'Synthetic',
        targetRole: 'doctor',
        billingInterval: 'monthly',
        priceEgp: '1.00',
      },
    });
    planId = plan.id;
    await db.subscription.create({
      data: {
        userId: ids[0],
        planId,
        planCode: plan.code,
        status: 'active',
        currentPeriodStart: new Date(Date.now() - 60000),
        currentPeriodEnd: new Date(Date.now() + 3600000),
      },
    });
    const visit = await db.consultation.create({
      data: {
        patientId: ids[1],
        doctorId: ids[0],
        status: 'pending',
        type: 'video',
        feeEgp: '2.00',
        scheduledAt: new Date(Date.now() - 60000),
      },
    });
    visitId = visit.id;
    await db.payment.create({
      data: {
        userId: ids[1],
        entityType: 'consultation',
        entityId: visitId,
        amountEgp: '2.00',
        method: 'bank_card',
        referenceCode: randomUUID(),
        provider: 'synthetic',
        providerTxnId: randomUUID(),
        status: 'successful',
        verifiedAt: new Date(),
      },
    });
    async function post(path, token, body = {}) {
      const res = await fetch(
        'http://127.0.0.1:17983/api/v1/consultations/' + visit.id + '/' + path,
        {
          method: 'POST',
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) throw Error(path + ' returned ' + res.status);
      return res.json();
    }
    await post('accept', participants[0]);
    await post('start', participants[0]);
    const credentials = await Promise.all(participants.map((t) => post('video-token', t)));
    const proc = spawn(
      process.env.MEDIA_TEST_PYTHON || 'python',
      [resolve('scripts/verify-consultation-media.py')],
      { stdio: ['pipe', 'inherit', 'pipe'], windowsHide: true },
    );
    // Client diagnostics can contain complete signaling URLs. Only forward scrubbed text.
    proc.stderr.on('data', (chunk) =>
      process.stderr.write(
        chunk
          .toString()
          .replace(/eyJ[\w.-]+/g, '[credential]')
          .replace(/access_token=[^&\s]+/g, 'access_token=[credential]'),
      ),
    );
    const finished = once(proc, 'exit');
    proc.stdin.end(JSON.stringify(credentials));
    const [code] = await finished;
    if (code !== 0) throw Error('Media verification failed');
    await post('notes', participants[0], {
      impression: 'monitor',
      followUpInterval: 'none',
      notesForPatient: 'Synthetic note',
    });
    const end = Date.now() + 12000;
    let seen = [];
    do {
      seen = await db.auditLog.findMany({
        where: { targetId: visit.id, action: 'video.participant_joined' },
      });
      if (seen.length >= 2) break;
      await new Promise((r) => setTimeout(r, 200));
    } while (Date.now() < end);
    if (seen.length !== 2) throw Error('Expected signed attendance events for both participants');
    const replay = await fetch('http://127.0.0.1:17983/api/v1/video/admit', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + credentials[0].token },
    });
    if (replay.status !== 401) throw Error('Consumed grant was accepted');
    const { RoomServiceClient } = require('livekit-server-sdk');
    const service = new RoomServiceClient(
      process.env.LIVEKIT_API_URL,
      process.env.LIVEKIT_API_KEY,
      process.env.LIVEKIT_API_SECRET,
    );
    const closeDeadline = Date.now() + 12000;
    while ((await service.listRooms()).length) {
      if (Date.now() > closeDeadline) throw Error('Room did not close');
      await new Promise((r) => setTimeout(r, 250));
    }
    console.log(
      'Signed attendance for both participants, consumed credential rejection and termination confirmed.',
    );
  } finally {
    try {
      if (db) {
        await db.videoAdmission.deleteMany({
          where: { consultationId: { in: visitId ? [visitId] : [] } },
        });
        await db.auditLog.deleteMany({ where: { targetId: { in: visitId ? [visitId] : [] } } });
        await db.payment.deleteMany({ where: { userId: { in: ids }, provider: 'synthetic' } });
        await db.consultation.deleteMany({ where: { id: { in: visitId ? [visitId] : [] } } });
        await db.subscription.deleteMany({ where: { userId: { in: ids } } });
        if (planId) await db.plan.delete({ where: { id: planId } });
        await db.user.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      try {
        if (app) await app.close();
      } finally {
        compose('down');
      }
    }
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
