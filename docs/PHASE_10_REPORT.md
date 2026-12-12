# Phase 10 — Chat & WebSockets

12 December 2026 · Naillix Backend · baseline `fc207f7aea32f6fe2d7191caf5834236bd0c9ad5`

TASK-10.1 passed local acceptance. The feature covers authenticated messaging between a patient and their assigned doctor. The project has completed 10 of 18 core phases (55.6% by phase count). Production approval and clinical validation remain separate milestones.

## Verified live behavior

The standalone check used two separate Node processes running the compiled Nest API, independent loopback listeners, one test PostgreSQL database, Redis DB 1 with a unique channel prefix and three initial Socket.IO clients. The patient connected to one process. The doctor and an unrelated patient connected to the other. All accounts, payments and messages were synthetic.

| Observation | Result |
|---|---|
| Authorized joins | Both participants joined. The outsider's join was rejected |
| End-to-end exchange | Patient message and doctor reply reached the other process with the same committed message IDs |
| Retry | Reusing the original key returned its original message ID and added zero rows |
| Read synchronization | The sender received the recipient's read event |
| Recovery | The patient disconnected. The doctor sent a third message. On reconnect, the exclusive cursor returned that one missed message. PostgreSQL contained three rows |
| Exclusion | The outsider received zero events throughout this scenario |
| Revocation | After database session revocation, the next doctor send disconnected the idle patient. Zero new messages reached the revoked recipient |
| Swagger | HTTP 200 for OpenAPI JSON, 66 paths and 79 operations. The new module contributes eight HTTP operations |

The E2E suite separately exercised delivery acknowledgements, unread counts, favorites, search, presence and authorization. During a deliberate outage of one Redis subscriber, the remote socket missed the event and the database history returned the committed message. The next live message arrived after resubscription. The simulated failure was limited to one subscriber connection. The results are functional observations on localhost, with no latency or capacity benchmark.

## Implementation and privacy decisions

- [Conversation REST API](CHAT_MODULE.md) covers opening by consultation, paginated lists and history, peer search, participant-specific favorites, receipt cursors and private image grants. [Socket contracts](WEBSOCKET_EVENTS.md) specify the six client commands, acknowledgements, emitted events and reconnect behavior. Swagger covers HTTP.
- The gateway uses the shared JWT, role, verification and subscription guard checks at admission. Sensitive operations and outgoing fanout recheck authentication and the active relationship. Membership is resolved from trusted PostgreSQL records. The Redis adapter relays identifiers for committed changes. The receiving API authorizes each local recipient before fetching and emitting the current message.
- The development policy allows a paid scheduled consultation within its booked interval. It applies to the assigned pair, including eligible clinic and video appointments. A later eligible appointment with the same doctor reopens that pair's existing history. The post-completion setting defaults to zero. The integration suite also checks a configured five-minute grace and its expiry.
- [Delivery flow](MESSAGE_DELIVERY_FLOW.md) covers locking and monotonic sequences, sender-scoped UUID retries, conflict responses, receipts and cursor recovery. The medical record is durable in PostgreSQL. Socket events can be lost or repeated. Three ID-only domain records per message prepare for Phase 14.
- [Attachment controls](CHAT_SECURITY.md) cover image validation, EXIF stripping, storage and audit. The MinIO exercise observed HTTP 403 anonymously, 200 with an authorized grant and 403 after expiry. The test used a one-second grant, compared with the normal 60-second default. Failed upload acknowledgement and abandoned lease cleanup were tested. An issued private URL may be used until its expiry.
- [Scaling](CHAT_SCALING_ARCHITECTURE.md) documents Redis channels, proxy requirements and test commands. [Flutter examples](CHAT_FLUTTER_INTEGRATION.md) illustrate integration. The backend uses WebSocket-only transport. Production requires WSS and private infrastructure. The service processes plaintext content.

## Database and compatibility

Two additive migrations bring the total to eight on both `naillix_test` and `naillix_dev`. Prisma migration status reported both current. The first migration backfilled existing sequence numbers and added retry, receipt, staging and domain-event fields. A synthetic legacy conversation with two messages created before migration retained both messages, their order and a previous read flag in the test database. The second migration validated historical sender membership and added database triggers to prevent nonparticipant writes and participant reassignment. Tests also attempted both forbidden database operations directly. See [schema](DATABASE_SCHEMA.md) and [relationships](DATABASE_ERD.md).

## Regression results

| Suite | Phase 09 | Added | Phase 10 passed |
|---|---:|---:|---:|
| Nest unit | 82 | 3 | 85 |
| Integration | 23 | 7 | 30 |
| E2E | 51 | 8 | 59 |
| FastAPI | 19 | 0 | 19 |
| **Total** | **175** | **18** | **193** |

The two final consecutive runs each passed 59/59 E2E tests across nine suites (95.155 s and 74.44 s). Both used the local FastAPI endpoint for the scan flow. Coverage included authentication, profiles, doctor verification, AI scanning, PDF authorization, booking contention, consultation lifecycle, chat and readiness. The two standalone live checks are additional to the 193 automated cases.

Prisma validation and generation, npm format, lint, type checking and build passed. Docker reported PostgreSQL, Redis, MinIO and Mailpit healthy. FastAPI readiness returned 200. Test fixtures used the isolated database, Redis logical database and private test bucket. The separate LiveKit regression decoded remote audio and 160×120 video on both clients, confirmed signed attendance, rejected replay of a consumed credential and verified termination. Pytest reported one upstream Starlette test-client deprecation warning.

## Reproduction

1. Configure the repository environment with separate development and test services. Start PostgreSQL, Redis, MinIO and Mailpit. Deploy the migrations to the intended database and check the target with Prisma migration status. Start the trained FastAPI service.
2. From the repository root run `npm run prisma:validate`, `npm run prisma:generate`, `npm run format`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm test` and `npm run test:int`.
3. Set `SCAN_TEST_AI_URL=http://127.0.0.1:8000` for trained-model coverage. Run `npm run test:e2e` twice. Run the AI service's Python interpreter with `-m pytest -q apps/ai-service/tests`.
4. Run `node --env-file=.env scripts/verify-chat-processes.cjs`. Inspect the aggregate output for two processes, one recovered message and zero unauthorized messages. For interactive testing, use synthetic participants with a scheduled paid test visit, open a thread and follow the [event table](WEBSOCKET_EVENTS.md) with a separate client per actor. Reuse a UUID and try a second patient. Disconnect the authorized recipient and fetch history after the last saved ID.
5. Set `MEDIA_TEST_PYTHON` to the local Python environment with LiveKit RTC and run `node --env-file=.env scripts/verify-consultation-media.cjs` for the synthetic two-party media regression.

## Outstanding decisions

The product owner still needs to approve messaging outside the booked interval, history access across subsequent visits and medical retention. Typing indicators, general documents, AI-report references, voice, editing and deletion have no confirmed contract in FR-24 or the reviewed screens. Existing scan and report authorization stays with the scan service. Dedicated chat appointment checkout remains outside TASK-10.1. The current test visit uses verified synthetic payment evidence. Phase 11 owns Paymob and refunds. Phase 14 owns push delivery.

Pending work includes OAuth provider configuration and deletion reauthentication, malware scanner deployment, clinical validation and model thresholds, production model packaging, TASK-07.2 standalone reviews and retake requests, LiveKit hosting/TURN and mobile validation, consultation extensions and no-show policy. npm reported 21 moderate and 7 high dependency findings during installation across the workspace. Their remediation remains open.

## File inventory

### Created

- `apps/api/prisma/migrations/20261212130000_secure_chat/migration.sql`
- `apps/api/prisma/migrations/20261212131500_chat_membership/migration.sql`
- `apps/api/src/modules/chat/chat-attachments.service.ts`
- `apps/api/src/modules/chat/chat-events.ts`
- `apps/api/src/modules/chat/chat-response.dto.ts`
- `apps/api/src/modules/chat/chat-transport.ts`
- `apps/api/src/modules/chat/chat.contract.spec.ts`
- `apps/api/src/modules/chat/chat.contract.ts`
- `apps/api/src/modules/chat/chat.controller.ts`
- `apps/api/src/modules/chat/chat.gateway.ts`
- `apps/api/src/modules/chat/chat.module.ts`
- `apps/api/src/modules/chat/conversation.service.ts`
- `apps/api/src/modules/chat/message.service.ts`
- `apps/api/test/chat-fixture.ts`
- `apps/api/test/chat.e2e-spec.ts`
- `apps/api/test/chat.int-spec.ts`
- `docs/CHAT_FLUTTER_INTEGRATION.md`
- `docs/CHAT_MODULE.md`
- `docs/CHAT_SCALING_ARCHITECTURE.md`
- `docs/CHAT_SECURITY.md`
- `docs/MESSAGE_DELIVERY_FLOW.md`
- `docs/PHASE_10_REPORT.md`
- `docs/WEBSOCKET_EVENTS.md`
- `scripts/verify-chat-processes.cjs`

### Modified

- `.env.example`
- `README.md`
- `apps/api/package.json`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/app.setup.ts`
- `apps/api/src/common/config/env.validation.ts`
- `apps/api/src/common/filters/global-http-exception.filter.ts`
- `apps/api/src/common/guards/active-subscription.guard.ts`
- `apps/api/src/common/guards/jwt-auth.guard.ts`
- `apps/api/src/common/guards/roles.guard.ts`
- `apps/api/src/common/guards/verified-doctor.guard.ts`
- `apps/api/src/common/logger/logger.module.ts`
- `apps/api/src/common/storage/storage.service.ts`
- `docs/API_ENDPOINTS.md`
- `docs/DATABASE_ERD.md`
- `docs/DATABASE_SCHEMA.md`
- `docs/ENVIRONMENT_VARIABLES.md`
- `docs/IMPLEMENTATION_TASKS.md`
- `docs/MISSING_REQUIREMENTS.md`
- `docs/REQUIREMENTS_TRACEABILITY.md`
- `docs/SECURITY_REQUIREMENTS.md`
- `package-lock.json`
