# Performance Test Report — Naillix Backend (Phase 17)

**Hardware:** Intel Core i7-7820HQ (8 logical cores, 2.90 GHz), 31.9 GB RAM, Windows 10 Pro, Docker Desktop, single NestJS API process (`apps/api/dist/main.js`).

## Summary of Measured Local Results
| Workload | Concurrency / Volume | Throughput / Time | Latency / Outcome |
|---|---:|---:|---|
| HTTP Baseline Read (`/health/live`, `/plans`) | 10 concurrent / 200 reqs | **664.0 RPS** (0.30s) | p50 **14.20 ms**, p95 **24.26 ms**, p99 **79.71 ms**, max **96.86 ms**, 0 errors |
| HTTP Spike Read (`/health/live`, `/plans`) | 30 concurrent / 300 reqs | **757.3 RPS** (0.40s) | p50 **36.79 ms**, p95 **86.45 ms**, p99 **101.50 ms**, max **102.38 ms**, 0 errors |
| Booking Concurrency (Tier 1 / 2 / 3) | 10 / 25 / 50 competing | 253.5 / 34.2 / 57.4 ms | Strictly **1 winner** & 9/24/49 conflicts in every tier; 0 overlaps |
| Financial Concurrency (Payment + Ledger) | 20x capture / 15x ledger | 175 ms total | Strictly **1 winner** each; append-only trigger verified |
| Admin Dashboard & Exports (`admin.int-spec`) | Synthetic test DB | 65.5 ms / 19.5 ms / 23.2 ms | Operational dash 65.5 ms, financial dash 19.5 ms, CSV export 23.2 ms (+124.1 KB heap) |
| Notification Backlog Consumer | 61 events | 1,792.4 ms | Zero duplicates; `NOT EXISTS` query **0.954 ms** |
| Socket.IO Unauthorized Handshake Load | 20 concurrent clients | 43.2 ms total | **20/20 rejected** cleanly |
| PostgreSQL Backup & Restore | 1.33 MiB dump (44 tables, 818 ledger rows) | Backup **1.21 s**, Restore **6.78 s** | 100% schema & row parity (`44|8|818|14`) |

> **Scope Caveat:** These are single-host local Docker measurements on synthetic datasets, NOT production capacity guarantees. Full staging k6 load and 15–30 minute soak testing remain Phase 18 staging validation work.
