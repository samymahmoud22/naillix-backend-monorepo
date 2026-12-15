/**
 * Phase 17 — Local HTTP Load/Spike, Socket.IO Load, OpenAPI Contract Export,
 * and PostgreSQL Backup/Restore Verification against isolated test infrastructure.
 * NEVER touches naillix_dev.
 */
const { spawn, execFileSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { io } = require('socket.io-client');

const PORT = 3096;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function runHttpWorkload(concurrency, totalRequests, paths) {
  const latencies = [];
  let ok = 0;
  let errors = 0;
  let issued = 0;
  const tStart = performance.now();

  const worker = async () => {
    while (true) {
      const idx = issued++;
      if (idx >= totalRequests) break;
      const path = paths[idx % paths.length];
      const t0 = performance.now();
      try {
        const res = await fetch(`${BASE_URL}${path}`);
        await res.text();
        const ms = performance.now() - t0;
        latencies.push(ms);
        if (res.status >= 200 && res.status < 300) ok++;
        else errors++;
      } catch {
        errors++;
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const durationSec = (performance.now() - tStart) / 1000;
  latencies.sort((a, b) => a - b);

  return {
    concurrency,
    totalRequests,
    ok,
    errors,
    rps: Number((totalRequests / durationSec).toFixed(1)),
    durationSec: Number(durationSec.toFixed(2)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    maxMs: latencies.length ? Number(latencies[latencies.length - 1].toFixed(2)) : 0,
  };
}

function runBackupAndRestoreVerification() {
  const restoreDb = 'naillix_restore_verify';
  const dbUser = process.env.POSTGRES_USER || 'naillix';
  const tBackupStart = performance.now();

  try {
    // 1. Recreate disposable restore DB (never touches naillix_dev)
    execFileSync(
      'docker',
      [
        'exec',
        'naillix-postgres',
        'psql',
        '-U',
        dbUser,
        '-d',
        'postgres',
        '-c',
        `DROP DATABASE IF EXISTS ${restoreDb};`,
      ],
      { stdio: 'pipe' },
    );
    execFileSync(
      'docker',
      [
        'exec',
        'naillix-postgres',
        'psql',
        '-U',
        dbUser,
        '-d',
        'postgres',
        '-c',
        `CREATE DATABASE ${restoreDb};`,
      ],
      { stdio: 'pipe' },
    );

    // 2. Dump naillix_test
    const dumpSql = execFileSync(
      'docker',
      ['exec', 'naillix-postgres', 'pg_dump', '-U', dbUser, '-d', 'naillix_test'],
      { maxBuffer: 50 * 1024 * 1024 },
    );
    const backupMs = Number((performance.now() - tBackupStart).toFixed(1));

    // 3. Restore into disposable naillix_restore_verify
    const tRestoreStart = performance.now();
    execFileSync(
      'docker',
      ['exec', '-i', 'naillix-postgres', 'psql', '-U', dbUser, '-d', restoreDb, '-v', 'ON_ERROR_STOP=1'],
      { input: dumpSql, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 50 * 1024 * 1024 },
    );
    const restoreMs = Number((performance.now() - tRestoreStart).toFixed(1));

    // 4. Verify table count & admin_roles + finance_entries count parity
    const queryCounts = (dbName) =>
      execFileSync(
        'docker',
        [
          'exec',
          'naillix-postgres',
          'psql',
          '-U',
          dbUser,
          '-d',
          dbName,
          '-tAc',
          "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public'), (SELECT count(*) FROM admin_roles), (SELECT count(*) FROM finance_entries), (SELECT count(*) FROM _prisma_migrations);",
        ],
        { encoding: 'utf8' },
      ).trim();

    const sourceCounts = queryCounts('naillix_test');
    const restoredCounts = queryCounts(restoreDb);
    if (sourceCounts !== restoredCounts) {
      throw new Error(`Backup/restore parity mismatch: src=${sourceCounts} vs dst=${restoredCounts}`);
    }

    return {
      ok: true,
      dumpSizeBytes: dumpSql.length,
      backupMs,
      restoreMs,
      parityTuple: sourceCounts,
    };
  } finally {
    try {
      execFileSync(
        'docker',
        [
          'exec',
          'naillix-postgres',
          'psql',
          '-U',
          dbUser,
          '-d',
          'postgres',
          '-c',
          `DROP DATABASE IF EXISTS ${restoreDb};`,
        ],
        { stdio: 'pipe' },
      );
    } catch {
      // ignore cleanup error
    }
  }
}

async function main() {
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(PORT),
    SWAGGER_ENABLED: 'true',
  };

  const apiProc = spawn('node', ['apps/api/dist/main.js'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${BASE_URL}/api/v1/health/ready`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 400));
    }
    if (!ready) throw new Error('Isolated API did not become ready');

    // 1. Export live OpenAPI contract artifact & count operations
    const openApiDoc = await (await fetch(`${BASE_URL}/api/docs-json`)).json();
    const openApiPath = resolve('docs', 'openapi-v1.json');
    writeFileSync(openApiPath, JSON.stringify(openApiDoc, null, 2) + '\n', 'utf8');
    const pathCount = Object.keys(openApiDoc.paths || {}).length;
    let opCount = 0;
    for (const methods of Object.values(openApiDoc.paths || {})) {
      for (const m of Object.keys(methods)) {
        if (['get', 'post', 'put', 'patch', 'delete', 'options', 'head'].includes(m)) opCount++;
      }
    }

    // 2. Baseline HTTP Read Load (10 concurrent, 200 reqs) & Spike (30 concurrent, 300 reqs)
    const readPaths = ['/api/v1/health/live', '/api/v1/plans'];
    const baselineLoad = await runHttpWorkload(10, 200, readPaths);
    const spikeLoad = await runHttpWorkload(30, 300, readPaths);

    // 3. Socket.IO Concurrent Unauthorized Rejection Load (20 concurrent handshakes)
    const tWs = performance.now();
    let rejectedCount = 0;
    await Promise.all(
      Array.from(
        { length: 20 },
        () =>
          new Promise((resolveWs) => {
            const s = io(`${BASE_URL}/notifications`, {
              transports: ['websocket'],
              auth: { token: 'invalid-jwt-token' },
              reconnection: false,
            });
            s.on('connect_error', () => {
              rejectedCount++;
              s.close();
              resolveWs();
            });
            s.on('connect', () => {
              s.close();
              resolveWs();
            });
            setTimeout(() => {
              s.close();
              resolveWs();
            }, 3000);
          }),
      ),
    );
    const wsRejectMs = Number((performance.now() - tWs).toFixed(1));

    // 4. PostgreSQL Backup & Restore Verification
    const backupRestore = runBackupAndRestoreVerification();

    console.log(
      JSON.stringify(
        {
          ok: true,
          openApi: { paths: pathCount, operations: opCount, artifact: 'docs/openapi-v1.json' },
          httpBaselineRead: baselineLoad,
          httpSpikeRead: spikeLoad,
          socketIoUnauthorizedLoad: { clients: 20, rejectedCount, totalMs: wsRejectMs },
          backupRestore,
        },
        null,
        2,
      ),
    );
  } finally {
    apiProc.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
