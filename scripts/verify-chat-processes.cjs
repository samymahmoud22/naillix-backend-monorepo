// Run from the repository root after npm run build. All fixtures use the test services.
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
  process.env.TS_NODE_PROJECT = 'apps/api/tsconfig.json';
  require('ts-node/register/transpile-only');
  const { chatFixture, chatIsolation } = require('../apps/api/test/chat-fixture.ts');
  chatIsolation();
  const { AppModule } = require('../apps/api/src/app.module.ts');
  const { Test } = require('@nestjs/testing');
  const sockets = [],
    nodes = [];
  let module, fixture;
  async function server() {
    const child = fork(__filename, ['--serve'], { silent: true });
    nodes.push(child);
    child.stdout.resume();
    child.stderr.resume();
    const ready = once(child, 'message', { signal: AbortSignal.timeout(20000) });
    const [url] = await ready;
    return url;
  }
  async function client(origin, token) {
    const s = io(origin + '/chat', {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      autoConnect: false,
    });
    sockets.push(s);
    const connected = next(s, 'connect');
    s.connect();
    await connected;
    return s;
  }
  const ack = (s, event, input) => s.timeout(4000).emitWithAck(event, input);
  // Socket.IO clients use component-emitter. Use bounded listeners for private messages.
  function next(s, event) {
    return new Promise((resolve, reject) => {
      function receive(value) {
        clearTimeout(timer);
        resolve(value);
      }
      const timer = setTimeout(() => {
        s.off(event, receive);
        reject(Error('Missing ' + event));
      }, 4000);
      s.once(event, receive);
    });
  }
  try {
    module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    fixture = await chatFixture(module);
    const a = await server();
    const b = await server();
    const headers = {
      authorization: 'Bearer ' + fixture.patient.token,
      'content-type': 'application/json',
    };
    const opened = await fetch(a + '/api/v1/conversations', {
      method: 'POST',
      headers,
      body: JSON.stringify({ consultationId: fixture.visit.id }),
    });
    assert.equal(opened.status, 201);
    const { id } = await opened.json(),
      room = { conversationId: id };
    let p = await client(a, fixture.patient.token);
    const d = await client(b, fixture.doctor.token),
      other = await client(b, fixture.outsider.token);
    const leaked = [];
    other.onAny((event) => leaked.push(event));
    for (const s of [p, d]) assert.equal((await ack(s, 'conversation:join', room)).ok, true);
    assert.equal((await ack(other, 'conversation:join', room)).ok, false);
    const first = { ...room, clientMessageId: randomUUID(), body: 'Synthetic patient message' };
    const received = next(d, 'message:created');
    const sent = await ack(p, 'message:send', first);
    assert.equal((await received).id, sent.data.message.id);
    const retry = await ack(p, 'message:send', first);
    assert.equal(retry.data.replay, true);
    assert.equal(retry.data.message.id, sent.data.message.id);
    const read = next(p, 'message:read');
    assert.equal(
      (await ack(d, 'message:read', { ...room, messageId: sent.data.message.id })).ok,
      true,
    );
    assert.equal((await read).isRead, true);
    const receivedReply = next(p, 'message:created');
    const reply = await ack(d, 'message:send', {
      ...room,
      clientMessageId: randomUUID(),
      body: 'Synthetic doctor reply',
    });
    assert.equal((await receivedReply).id, reply.data.message.id);
    p.disconnect();
    const offline = await ack(d, 'message:send', {
      ...room,
      clientMessageId: randomUUID(),
      body: 'Synthetic offline message',
    });
    p = await client(a, fixture.patient.token);
    assert.equal((await ack(p, 'conversation:join', room)).ok, true);
    const history = await fetch(
      a + '/api/v1/conversations/' + id + '/messages?after=' + reply.data.message.id,
      { headers },
    );
    const recovered = (await history.json()).items;
    assert.deepEqual(
      recovered.map((m) => m.id),
      [offline.data.message.id],
    );
    const persisted = await fixture.db.message.count({ where: { conversationId: id } });
    assert.equal(persisted, 3);
    await fixture.db.refreshToken.update({
      where: { id: fixture.patient.actor.sessionId },
      data: { revokedAt: new Date() },
    });
    const privateAfterRevoke = [];
    p.on('message:created', (m) => privateAfterRevoke.push(m.id));
    const closed = next(p, 'disconnect');
    assert.equal(
      (
        await ack(d, 'message:send', {
          ...room,
          clientMessageId: randomUUID(),
          body: 'Synthetic after revocation',
        })
      ).ok,
      true,
    );
    await closed;
    assert.equal(privateAfterRevoke.length, 0);
    assert.equal(leaked.length, 0);
    const swagger = await fetch(a + '/api/docs-json');
    assert.equal(swagger.status, 200);
    const { paths } = await swagger.json();
    assert.ok(paths['/api/v1/conversations/{id}/messages'].post.responses['201']);
    console.log(
      JSON.stringify({
        apiProcesses: nodes.length,
        initialClients: 3,
        authorizedDirections: 2,
        firstThreeMessages: persisted,
        replayedRowsAdded: persisted - 3,
        missedRecovered: recovered.length,
        outsiderEvents: leaked.length,
        revokedRecipientMessages: privateAfterRevoke.length,
        swaggerPaths: Object.keys(paths).length,
        swaggerOperations: Object.values(paths).reduce(
          (n, item) =>
            n +
            Object.keys(item).filter((k) => ['get', 'post', 'put', 'patch', 'delete'].includes(k))
              .length,
          0,
        ),
      }),
    );
  } finally {
    sockets.forEach((s) => s.disconnect());
    for (const child of nodes) {
      if (child.exitCode !== null || child.signalCode) continue;
      const exited = once(child, 'exit');
      if (child.connected) child.disconnect();
      const timer = setTimeout(() => child.kill(), 6000);
      await exited.finally(() => clearTimeout(timer));
    }
    await fixture?.cleanup();
    await module?.close();
  }
}
process.env.NODE_ENV = 'test';
process.env.SWAGGER_ENABLED = 'true';
if (!process.argv.includes('--serve')) process.env.CHAT_CHANNEL_PREFIX = 'smoke-' + randomUUID();
(process.argv.includes('--serve') ? serve() : verify()).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
