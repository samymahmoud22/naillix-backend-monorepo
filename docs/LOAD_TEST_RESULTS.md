# Baseline HTTP Load Test Results — Phase 17

Executed via `node --env-file=.env scripts/verify-phase17-performance-and-backup.cjs` against a single built NestJS API process (`apps/api/dist/main.js`, `NODE_ENV=test`, isolated `naillix_test` & Redis DB 1).

| Metric | Baseline (10 Concurrent, 200 Reqs) | Spike (30 Concurrent, 300 Reqs) |
|---|---:|---:|
| Total Requests | 200 | 300 |
| Successful (`2xx`) | 200 (100%) | 300 (100%) |
| Unexpected Errors | 0 | 0 |
| Duration | 0.30 s | 0.40 s |
| Throughput | **664.0 RPS** | **757.3 RPS** |
| p50 Latency | **14.20 ms** | **36.79 ms** |
| p95 Latency | **24.26 ms** | **86.45 ms** |
| p99 Latency | **79.71 ms** | **101.50 ms** |
| Max Latency | **96.86 ms** | **102.38 ms** |

Endpoints tested: `GET /api/v1/health/live`, `GET /api/v1/plans`. `k6` was not installed on the local host; staging k6 load testing is recommended in Phase 18.
