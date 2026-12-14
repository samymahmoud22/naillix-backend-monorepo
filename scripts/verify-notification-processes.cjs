// Two-process Redis multi-instance Socket.IO verification for Phase 14 (/notifications).
// Run from repository root after `npm run build` with `--env-file=.env`.
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { io } = require('socket.io-client');

async function serve() {
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../apps/api/dist/app.module');
  const { configureApp } = require('../apps/api/dist/app.setup');
  const app = await NestFactory.create(AppModule, { logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  process.once('disconnect', () =>
    app.close().catch(() => {
      process.exitCode = 1;
    }),
  );
  process.send(await app.getUrl());
}

async function verify() {
  process.env.NODE_ENV = 'test';
  process.env.ARGON2_MEMORY_COST_KIB = '16384';
  process.env.ARGON2_TIME_COST = '2';

  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient({
    datasources: { db: { url: process.env.TEST_DATABASE_URL } },
  });
  await prisma.$connect();

  const nodes = [];
  const sockets = [];
  const createdEmails = [];

  async function spawnNode() {
    const child = fork(__filename, ['--serve'], {
      silent: true,
      env: { ...process.env, NODE_ENV: 'test' },
    });
    nodes.push(child);
    child.stdout.resume();
    child.stderr.resume();
    const [url] = await once(child, 'message', { signal: AbortSignal.timeout(25000) });
    return url;
  }

  async function registerAndLogin(baseUrl, prefix) {
    const email = `${prefix}.${randomUUID().slice(0, 8)}@naillix.test`;
    createdEmails.push(email);
    const password = 'MultiNodePass#2026';
    const ip = `10.144.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}`;

    const reg = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify({
        email,
        password,
        confirmPassword: password,
        fullName: 'Synthetic MultiNode User',
        role: 'patient',
        acceptTerms: true,
      }),
    });
    assert.equal(reg.status, 201);

    let otp;
    for (let i = 0; i < 25; i += 1) {
      const s = await fetch(`http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
      if (s.ok) {
        const body = await s.json();
        const msg = body.messages?.[0];
        if (msg) {
          const d = await (await fetch(`http://localhost:8025/api/v1/message/${msg.ID}`)).json();
          const m = d.Text?.match(/Verification code:\s*(\d{6})/);
          if (m?.[1]) {
            otp = m[1];
            break;
          }
        }
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(otp, 'OTP must arrive in Mailpit');

    const ver = await fetch(`${baseUrl}/api/v1/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify({ email, code: otp }),
    });
    assert.equal(ver.status, 200);

    const login = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200);
    const body = await login.json();
    return { id: body.user.id, email, token: body.accessToken };
  }

  function connectSocket(origin, token) {
    return new Promise((resolve, reject) => {
      const s = io(`${origin}/notifications`, {
        auth: { token },
        transports: ['websocket'],
        reconnection: false,
      });
      sockets.push(s);
      const t = setTimeout(() => reject(new Error('Socket connect timeout')), 8000);
      s.once('connect', () => {
        clearTimeout(t);
        resolve(s);
      });
      s.once('connect_error', (err) => {
        clearTimeout(t);
        reject(err);
      });
    });
  }

  try {
    const nodeA = await spawnNode();
    const nodeB = await spawnNode();

    const userA = await registerAndLogin(nodeA, 'p14.multi.a');
    const userB = await registerAndLogin(nodeB, 'p14.multi.b');

    const socketAOnNodeA = await connectSocket(nodeA, userA.token);
    const socketBOnNodeB = await connectSocket(nodeB, userB.token);

    const bystanderEvents = [];
    socketBOnNodeB.on('notification:read', (e) => bystanderEvents.push(e));
    socketBOnNodeB.on('notification:unread_count', (e) => bystanderEvents.push(e));

    // Create unread notification for userA in PostgreSQL
    const notif = await prisma.notification.create({
      data: {
        userId: userA.id,
        category: 'security',
        type: 'security.password_changed',
        dedupKey: `multi-node-${randomUUID()}`,
        title: 'Password updated',
        body: 'Cross-instance Redis delivery check.',
      },
    });

    const readEventOnNodeA = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Timed out waiting for cross-node Socket.IO event')), 6000);
      socketAOnNodeA.once('notification:read', (payload) => {
        clearTimeout(t);
        resolve(payload);
      });
    });

    // Mutate read state on Node B -> must broadcast over Redis adapter to User A connected on Node A!
    const patchRes = await fetch(`${nodeB}/api/v1/notifications/${notif.id}/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(patchRes.status, 200);

    const payload = await readEventOnNodeA;
    assert.equal(payload.notificationId, notif.id);
    assert.equal(payload.unreadCount, 0);

    await new Promise((r) => setTimeout(r, 250));
    assert.equal(bystanderEvents.length, 0, 'Bystander must receive zero private events');

    console.log(
      JSON.stringify({
        ok: true,
        nodeA,
        nodeB,
        verifiedCrossInstanceEvent: 'notification:read',
        notificationId: notif.id,
        bystanderLeakCount: bystanderEvents.length,
      }),
    );
  } finally {
    for (const s of sockets) {
      if (s.connected) s.disconnect();
    }
    if (createdEmails.length > 0) {
      await prisma.user.deleteMany({ where: { email: { in: createdEmails } } }).catch(() => undefined);
    }
    await prisma.$disconnect();
    for (const child of nodes) {
      if (child.connected) child.disconnect();
    }
    await Promise.all(
      nodes.map(
        (child) =>
          new Promise((resolve) => {
            if (child.exitCode !== null) return resolve();
            const killer = setTimeout(() => {
              child.kill('SIGKILL');
              resolve();
            }, 4000);
            child.once('exit', () => {
              clearTimeout(killer);
              resolve();
            });
          }),
      ),
    );
  }
}

if (process.argv.includes('--serve')) {
  serve().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  verify().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
