# Naillix Backend — Production Architecture

## 1. High-Level Topology

```mermaid
flowchart LR
  Client["Flutter Mobile & Admin Web Clients"] -->|HTTPS / WSS 443| Edge["Nginx Edge Proxy (public_edge)"]
  subgraph PrivateMesh["Private Internal Network (private_mesh — internal: true)"]
    Edge --> API["NestJS API Replicas (:3000)"]
    API --> PG["PostgreSQL 16 (naillix_app role)"]
    API --> Redis["Redis 7 (Cache, BullMQ, Socket.IO Adapter)"]
    API --> S3["Private S3 / MinIO Object Storage"]
    API --> ClamAV["ClamAV Engine (:3310 INSTREAM)"]
    API --> AI["FastAPI AI Service (:8000, AI_MODEL_DIR=/models)"]
  end
  API -->|Signed Server API| Paymob["Paymob Gateway"]
  API -->|Signed Server API| LiveKit["LiveKit + TURN"]
  API -->|Admin SDK| FCM["Firebase Cloud Messaging"]
  API -->|TLS SMTP| Mail["Transactional SMTP Provider"]
```

## 2. Network Isolation & Trust Boundaries

- **Public Edge (`public_edge`):** Only `nginx` (`infra/nginx/nginx.conf`) binds host ports `80` (301 redirect to HTTPS) and `443` (TLS 1.2/1.3, HSTS, security headers, 15 MiB request body cap, `/socket.io/` upgrade, `/api/docs` blocked with 404).
- **Private Mesh (`private_mesh`, `internal: true`):** `api`, `ai-service`, `clamav`, `postgres`, and `redis` expose zero host ports in `docker-compose.prod.yml`.
- **Internal Service Authentication:** `ai-service` requires `X-Internal-API-Key` verified with constant-time `hmac.compare_digest` and rejects unauthenticated requests with `401`.
- **Horizontal Scaling:** Multiple NestJS API instances share session revocation, rate limiting, BullMQ queues, and Socket.IO pub/sub fan-out via Redis 7 (`@socket.io/redis-adapter`).
- **Medical & Financial Data Boundaries:**
  - Private medical images and doctor verification documents are stored exclusively in private object storage and served only via short-lived presigned URLs after authorization + audit logging.
  - Financial records use an append-only PostgreSQL ledger (`finance_entries`) enforced by a database trigger (`P0001: Financial journal is append only`).
  - Sensitive fields (Admin TOTP secrets, doctor bank IBANs, FCM device tokens) are encrypted at rest using AES-256-GCM with dedicated environment keys.
