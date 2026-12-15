# Naillix Backend — Disaster Recovery Plan

## 1. Target Objectives (Configurable by Business Owner)

- **RPO (Recovery Point Objective):** ≤ 15 minutes (with managed PostgreSQL PITR) or ≤ 24 hours (daily `pg_dump` tier).
- **RTO (Recovery Time Objective):** ≤ 60 minutes for full service restoration on a clean region/host.

## 2. Failure Scenarios & Recovery Actions

| Scenario | Impact | Recovery Procedure |
| :--- | :--- | :--- |
| **API Container Crash** | Zero/brief impact (multi-replica) | Docker/orchestrator restarts container automatically; Redis preserves sessions, queues, and Socket.IO state. |
| **Redis Outage** | Rate limits, BullMQ, WS fan-out paused | Restore Redis AOF volume or failover to managed Redis replica; BullMQ resumes durable PostgreSQL outbox events without loss. |
| **PostgreSQL Corruption / Region Loss** | Service unavailable | Provision clean PostgreSQL 16 instance, apply `infra/postgres/init-roles.sql`, restore latest verified `.dump` + WAL via `scripts/restore-postgres.sh`, verify ledger integrity. |
| **Private Object Storage Loss** | Medical images & docs inaccessible | Enable cross-region replication / versioning on S3 bucket; never store medical binaries on ephemeral container disks. |
| **AI Service / ClamAV Outage** | Scans queued / restricted uploads fail closed | Scans stay safely queued in PostgreSQL (`processingState=queued`); restricted uploads reject safely (fail-closed) until ClamAV recovers. |
