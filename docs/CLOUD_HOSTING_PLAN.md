# Naillix Backend — Cloud Hosting Plan

## 1. Region & Latency Selection

- Primary user base is in Egypt (Cairo `Africa/Cairo`, GMT+2).
- Recommended regions: **AWS `me-central-1` (UAE) or `eu-central-1` (Frankfurt)**, or **GCP `me-central1` (Doha) / `europe-west1`**.

## 2. Hosting Options

| Option | Target Stage | Components | Est. Monthly Cost (USD) |
| :--- | :--- | :--- | :--- |
| **A. Single Hardened VPS + Docker Compose** | Graduation Demo / Early Beta | 4 vCPU / 8–16 GB RAM VPS (Hetzner/DigitalOcean), `docker-compose.prod.yml`, Cloudflare R2 / S3 private bucket, managed or local Postgres + off-site encrypted backups | \$35–\$70 / mo |
| **B. Managed Cloud (AWS ECS / GCP Cloud Run)** | Production Launch | Managed PostgreSQL 16 (Multi-AZ), Managed Redis 7, Private S3 (SSE-KMS), ECS Fargate / Cloud Run for NestJS API, dedicated 2 vCPU / 4 GB instance for FastAPI AI + ClamAV, LiveKit Cloud + TURN | \$180–\$450 / mo |

## 3. External Service Cost Notes

- **Paymob:** Transaction percentage + fixed EGP fee (requires Egyptian merchant onboarding).
- **LiveKit Cloud / Self-Hosted TURN:** Free dev tier; production requires paid LiveKit Cloud or dedicated coturn server for NAT traversal.
- **Firebase Cloud Messaging (FCM):** Free for push delivery; requires Firebase project service account.
- **Transactional SMTP (Resend / AWS SES / Postmark):** Free/low-cost tiers (\$0–\$20/mo).
