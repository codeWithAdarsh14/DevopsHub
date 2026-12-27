# DevOpsHub — Interview Knowledge Log

## 1. GitHub App Integration Architecture

DevOpsHub integrates with GitHub using a **GitHub App** (rather than a legacy personal access token or broad OAuth app) inside the Express + Prisma modular monolith:

- **`server/src/config/env.js`**: Lazily validates GitHub App configuration (`GITHUB_APP_ID`, `GITHUB_APP_SLUG`, RSA `GITHUB_APP_PRIVATE_KEY` with `\n` normalization, `GITHUB_WEBHOOK_SECRET`) so the core API can still boot in environments where GitHub is not yet configured.
- **`server/src/config/github.js`**: Generates short-lived **RS256** App JWTs (`iat` backdated 60s for clock skew, `exp` 9m <= GitHub's 10m max) and fetches **1-hour installation access tokens** cached in memory with a 5-minute proactive refresh buffer and in-flight request deduplication.
- **`server/src/modules/github/github.*`**: Manages the installation lifecycle (`GET /install/url`, `GET /install/callback`, `GET /installations`, `DELETE /installations/:installationId`) and installation repository discovery (`GET /installations/:installationId/repositories`).
- **`server/src/modules/projects/project.*`**: Links verified GitHub repositories to projects (`PUT /api/projects/:projectId/repository`) and unlinks them safely (`DELETE /api/projects/:projectId/repository`).
- **`server/src/modules/github/webhook.*`**: Ingests GitHub lifecycle webhooks (`POST /api/github/webhooks`) with raw-body HMAC verification and idempotent delivery tracking.

---

## 2. Authentication & Authorization Boundaries

Four distinct trust boundaries are kept strictly separate:

1. **DevOpsHub JWT Auth (`authMiddleware`):** Authenticates the user (`req.user`) via HS256 access tokens + SHA-256 hashed refresh cookies.
2. **Platform RBAC (`requirePlatformRole`):** `SUPER_ADMIN` vs `USER`. Project `ADMIN` never grants platform privileges, and `SUPER_ADMIN` never bypasses project membership.
3. **Project RBAC (`requireProjectRole`):** `OWNER > ADMIN > MEMBER > VIEWER`. Only `OWNER` and `ADMIN` can link/unlink repositories; non-members receive `404` to prevent project UUID enumeration.
4. **GitHub App & Installation Auth:**
   - **App JWT (RS256):** Authenticates *DevOpsHub* to GitHub; never leaves the backend.
   - **Installation Access Token:** Scoped to a single `installationId`; cached in memory only, never stored in PostgreSQL, and never returned to clients.

---

## 3. Installation & Repository Ownership Separation

- **Installation ownership (`GitHubInstallation.userId`):** Created via one-time CSPRNG `state` stored as a SHA-256 hash (`GitHubInstallState`, 10-minute TTL, atomically consumed before calling GitHub). Callbacks never trust query-supplied `userId`, and never silently transfer an installation to another user (`409 Conflict`).
- **Project ownership (`Project.userId` + `ProjectMember.role = OWNER`):** Enforced as an invariant inside row-locked transactions.
- **Ownership transfer interaction:** Transferring project ownership preserves linked repository metadata and **never** transfers `GitHubInstallation` ownership. The new project owner cannot list or re-link using the previous owner's installation (`404`); instead, they can unlink the old repository and link one from their own installation.
- **Repository verification:** `PUT /api/projects/:projectId/repository` ignores client-supplied repo metadata and fetches/verifies the repository directly from GitHub under the caller's active, non-suspended installation. `Project.githubRepoId` is `@unique` (`P2002` → `409`).

---

## 4. Webhook Lifecycle, Reliability & Concurrency

- **Raw-body signature verification:** `POST /api/github/webhooks` is mounted with `express.raw({ type: 'application/json', limit: '2mb' })` **before** `express.json()` and `generalApiLimiter` (using a dedicated `webhookLimiter` of 120 req / 8 min). `HMAC-SHA256` is verified with `crypto.timingSafeEqual` before JSON parsing or database writes.
- **Idempotent delivery claiming (`GitHubWebhookDelivery`):**
  - Unique `deliveryId` (`X-GitHub-Delivery`) prevents duplicate processing via Prisma `P2002`.
  - Event + action identity check rejects reused delivery IDs with mismatched `X-GitHub-Event` or `action` (`409`).
  - `FAILED` deliveries can be atomically reclaimed on retry.
  - **Stale `RECEIVED` lease recovery + fencing:** If a worker crashes mid-processing, deliveries stuck in `RECEIVED` past `STALE_RECEIVED_LEASE_MS` (2 minutes) are atomically reclaimed via `updateMany({ where: { id, status: 'RECEIVED', updatedAt: { lte: staleCutoff } } })`. Processing commits inside a transaction fenced on `{ id, status: 'RECEIVED', updatedAt: claim.leaseTimestamp }`, preventing a stalled worker from overwriting a newer worker's state.
- **Atomic state & cache invalidation:** Event mutations and the `PROCESSED` transition commit in one `prisma.$transaction`; in-memory token cache invalidation (`deleted`, `suspend`) runs only after the transaction commits.

---

## 5. Key Security Decisions & Trade-offs

- **In-memory installation token cache + in-flight deduplication:** Avoids persisting sensitive GitHub tokens in PostgreSQL while preventing thundering-herd token requests. *Trade-off:* Per-process cache assumes single-instance MVP; multi-instance deployments would share tokens via Redis or accept per-instance caching.
- **Soft-disconnect (`removedAt`) on `GitHubInstallation`:** Preserves auditability and avoids breaking historical references while hiding disconnected installations from active queries (`removedAt: null`).
- **404 vs 403/409:** Non-owners/non-members receive `404` on installations and projects to avoid existence leakage; suspended installations return `409` to the owner so the UI can surface actionable status.

---

## 6. Interview Questions & Answers

1. **Why use a GitHub App instead of storing user OAuth tokens for DevOpsHub?**
   - GitHub App installation tokens are short-lived (1 hour), scoped strictly to selected repositories, decoupled from individual user password/session lifecycles, and can be suspended/revoked cleanly via webhooks without storing long-lived user credentials.
2. **How do you prevent CSRF and account-hijacking on GitHub App installation callbacks?**
   - Before redirecting to GitHub, the authenticated user generates a 32-byte CSPRNG `state` whose SHA-256 hash is stored in PostgreSQL bound to `req.user.id` with a 10-minute expiry. The callback atomically consumes the hash (`updateMany` where `consumedAt: null`), derives `userId` exclusively from that record, and rejects cross-user claims on an existing `installationId` with `409`.
3. **Why is `express.raw()` required for GitHub webhooks, and how do you handle retries safely?**
   - GitHub signs the exact raw byte payload (`X-Hub-Signature-256`); re-serializing parsed JSON can alter whitespace/key order and break HMAC verification. Retries are handled idempotently using a unique `deliveryId` table (`RECEIVED` / `PROCESSED` / `FAILED`), stale-lease recovery, and timestamp-based lease fencing inside a database transaction.
4. **What happens when project ownership is transferred on a project with a linked GitHub repository?**
   - `Project.userId` and `ProjectMember` `OWNER` roles update atomically, while `GitHubInstallation.userId` remains with the original installer. Authorization checks on installation endpoints always verify `installation.userId === req.user.id`, so the new project owner cannot abuse the previous owner's installation token.

---

## 7. Pipeline & Execution Schema Decisions

- **`Pipeline` vs. `PipelineExecution` vs. `Deployment`:**
  - `Pipeline` represents a configured CI/CD workflow definition on a `Project` (with optional `branch` filter and `isActive` flag).
  - `PipelineExecution` represents an individual run instance of a `Pipeline`.
  - `Deployment` remains decoupled from `PipelineExecution` (referencing `executionId` optionally with `onDelete: SetNull`) so environment rollouts are tracked independently of CI runs.
- **Workflow ID vs. Run ID:**
  - `Pipeline.githubWorkflowId` (`BigInt? @unique`) identifies the GitHub Actions workflow definition.
  - `PipelineExecution.githubRunId` (`BigInt? @unique`) identifies an individual workflow run, paired with `runNumber` (`#N`) and `htmlUrl`.
- **Run Attempts & Reruns:**
  - `PipelineExecution.runAttempt` (`Int @default(1)`) tracks GitHub Actions re-runs of the same `githubRunId` so re-runs can reset terminal statuses cleanly without creating duplicate run rows.
- **Raw GitHub Conclusion vs. Normalized Execution Status:**
  - `PipelineExecution.status` stores the normalized `ExecutionStatus` enum (`QUEUED`, `IN_PROGRESS`, `SUCCESS`, `FAILURE`, `CANCELLED`), while `PipelineExecution.conclusion` preserves the raw GitHub conclusion string (e.g., `timed_out`, `startup_failure`, `skipped`) for diagnostics.
- **Derived Execution Duration:**
  - Execution duration is computed at read time from `completedAt - startedAt` rather than persisted as a redundant column, preventing drift.
- **Pipeline Deactivation Policy:**
  - Deleting a pipeline in the MVP performs a soft deactivation (`isActive = false`) rather than hard-deleting the `Pipeline` row, preserving historical `PipelineExecution` and `Deployment` audit trails.

---

## 8. Pipeline CRUD & Workflow Verification

- **Route Hierarchy & Authorization:** Mounted at `/api/projects/:projectId/pipelines` with `authMiddleware` → `validateRequest` → `requireProjectRole('VIEWER' | 'ADMIN')`. `SUPER_ADMIN` never bypasses project membership.
- **Parent-Scoped Queries:** `getPipelineById`, `updatePipeline`, and `deactivatePipeline` always scope by `{ id: pipelineId, projectId }`, returning `404` for cross-project or missing IDs to prevent IDOR/BOLA.
- **Server-Side Workflow Verification:** `POST /api/projects/:projectId/pipelines` requires a linked repository, verifies that the project's `GitHubInstallation` is owned by the caller (`404`), active (`removedAt === null`), and not suspended (`409`), and verifies the workflow against GitHub's `/repos/{owner}/{repo}/actions/workflows` API (with URL-encoded repo segments)—storing GitHub's canonical `githubWorkflowId` and `workflowPath` rather than trusting client-supplied metadata.
- **Immutable Workflow Identity:** `PATCH /api/projects/:projectId/pipelines/:pipelineId` explicitly rejects requests containing `githubWorkflowId` or `workflowPath` with HTTP `400` rather than silently stripping them, permitting updates only to `name`, `branch`, and `isActive`.
- **TOCTOU Prevention & Lock Ordering Without Long DB Locks:** `createPipeline()` verifies repository linkage and installation state *before* calling GitHub (never holding a DB transaction open across external HTTP calls), then opens a short transaction that locks `Project` (`FOR UPDATE`) and then `GitHubInstallation` (`FOR UPDATE`), re-checking repository linkage, `userId`, `suspendedAt`, and `removedAt` immediately before inserting. Because `disconnectInstallation()`, webhook lifecycle handlers, unlink, and ownership transfer never acquire locks in the reverse order (`GitHubInstallation` → `Project`), no deadlock is introduced.
- **Idempotent Soft Deletion:** `DELETE /api/projects/:projectId/pipelines/:pipelineId` sets `isActive = false` idempotently while keeping `PipelineExecution` and `Deployment` history intact.

---

## 9. PipelineExecution APIs & `workflow_run` Webhook Ingestion

- **Read APIs & Parent-Scoped Isolation:**
  - `GET /api/projects/:projectId/pipelines/:pipelineId/executions` (paginated `page`/`limit`, max `100`, optional `status` filter, deterministic ordering `createdAt DESC, id DESC`) and `GET .../:executionId`.
  - Both enforce `authMiddleware` → `validateRequest` → `requireProjectRole('VIEWER')`, with parent-scoped queries (`{ id: executionId, pipelineId, pipeline: { projectId } }`) returning `404` on cross-project/cross-pipeline IDs.
  - `durationMs` is derived at read time (`completedAt - startedAt`, or `null` if either is absent).
- **Webhook Lifecycle & Status Mapping (`workflow_run`):**
  - Reuses raw-body HMAC-SHA256 verification, `GitHubWebhookDelivery` idempotency, stale-lease recovery, and lease fencing without modification.
  - Supports `requested`, `in_progress`, and `completed`; maps GitHub statuses/conclusions to `ExecutionStatus` (`QUEUED`, `IN_PROGRESS`, `SUCCESS`, `FAILURE`, `CANCELLED`), mapping unrecognized non-null `completed` conclusions to `FAILURE` while preserving the raw `conclusion` string. Unrecognized statuses are safely ignored.
  - `startedAt` uses `workflow_run.run_started_at` only (never `created_at`); `completedAt` uses `completed_at || updated_at` only for terminal states.
- **Abort-Free Concurrency & Monotonic State Machine:**
  - Global lock order is strictly acyclic: **`GitHubWebhookDelivery → Project → GitHubInstallation → PipelineExecution`**.
  - Inside the lease-fenced transaction, new runs execute `INSERT ... ON CONFLICT ("githubRunId") DO NOTHING` followed by `SELECT ... FOR UPDATE`—avoiding `P2002` inside an aborted PostgreSQL transaction under concurrent distinct `deliveryId`s.
  - Enforces rerun & transition invariants: lower `runAttempt` ignored; same `runAttempt` blocks `IN_PROGRESS → QUEUED` and makes terminal states immutable (blocking both terminal → non-terminal and terminal → different terminal); higher `runAttempt` updates the existing row in place and resets `completedAt` to `null` if non-terminal.
- **Debugging & Implementation Lessons:**
  - In Express 5, `req.query` is a read-only getter, so middleware mutations to `req.query` do not replace raw query strings—controllers must explicitly coerce numeric pagination params (`Number(req.query.page)`) before passing them to Prisma (`skip`/`take`).
  - Parallel database-heavy test suites against serverless Neon PostgreSQL can trigger transient `P2028` transaction timeouts; running DB integration suites sequentially avoids artificial contention.

### Day 9 Interview Questions & Answers

1. **Why use `INSERT ... ON CONFLICT ("githubRunId") DO NOTHING` + `SELECT ... FOR UPDATE` instead of catching Prisma `P2002` inside a transaction?**
   - In PostgreSQL, any constraint violation (`23505` / Prisma `P2002`) aborts the current transaction block, causing all subsequent queries in that transaction to fail (`25P02`). `ON CONFLICT DO NOTHING` handles concurrent inserts from distinct `deliveryId`s without aborting the transaction, allowing the losing worker to immediately `SELECT ... FOR UPDATE` the winning row and apply monotonic state transitions.
2. **How do you prevent out-of-order `workflow_run` webhooks and GitHub reruns from corrupting execution history?**
   - Each `PipelineExecution` tracks `runAttempt` alongside `status` and raw `conclusion`. Lower `runAttempt` events are ignored (`stale_attempt`), same-attempt transitions are monotonic (`IN_PROGRESS → QUEUED` and any terminal → non-terminal/different-terminal are rejected), and higher `runAttempt` events update the existing run row in place while resetting `completedAt` to `null` for non-terminal states.
3. **Why is `Pipeline` deletion implemented as soft deactivation (`isActive = false`) instead of a hard `DELETE`?**
   - Hard-deleting a `Pipeline` would cascade-delete its `PipelineExecution` history and null out `Deployment.executionId`. Soft deactivation preserves historical CI/CD audit trails while preventing new `workflow_run` webhooks from creating executions on deactivated pipelines.
4. **How are lock-order deadlocks prevented across `createPipeline`, `disconnectInstallation`, `unlinkProjectRepository`, and `workflow_run` webhooks?**
   - Every multi-table transaction follows a single acyclic lock hierarchy (`GitHubWebhookDelivery → Project → GitHubInstallation → PipelineExecution`), and external GitHub API calls are always executed outside database transactions.

---

## 10. Day 10 Stage 2: Background-Job & Real-Time Infrastructure Foundation

- **Installed Dependencies (`server/package.json`):**
  - Added `bullmq` (`^6.9.2`), `ioredis` (`^6.2.0`), `socket.io` (`^4.8.4`), `@socket.io/redis-adapter` (`^8.3.0`), and `@socket.io/redis-emitter` (`^5.1.0`). No frontend packages (`socket.io-client`) were installed in Stage 2.
  - Confirmed `bullmq@6.9.2` declares `peerDeps.ioredis >= 5.0.0`, compatible with `ioredis@6.2.0`.
- **Feature-Flagged Redis Configuration (`server/src/config/env.js`, `.env.example`):**
  - Added optional `REDIS_URL` and `ENABLE_WEBHOOK_QUEUE` (default `false` via strict `parseBooleanEnv` accepting only `true`/`false`).
  - `validateRedisConfig()` validates non-empty `redis://` or `rediss://` URIs only when Redis features are invoked and never includes connection URIs or credentials in error messages or logs.
  - Application startup and existing synchronous webhook behavior continue with zero Redis dependency when `ENABLE_WEBHOOK_QUEUE=false`.
- **Additive Schema Changes (`GitHubWebhookDelivery`):**
  - Migration `20261226073603_add_webhook_queue_timestamps` adds nullable `queuedAt` and `processingStartedAt` timestamps plus a composite `@@index([status, updatedAt])` index to support separating enqueue tracking from worker execution leases during future reconciliation.
- **Modular Infrastructure Primitives (Not Yet Wired to Webhooks or HTTP Server):**
  - `server/src/config/redis.js`: lazy `ioredis` client factory (`maxRetriesPerRequest: null`, `enableReadyCheck: true`, `lazyConnect: true`), singleton accessor, safe error logging without URIs/credentials, and graceful disconnect helpers.
  - `server/src/queues/webhook.queue.js`: lazy BullMQ `Queue` (`github-webhooks`) with default retry/backoff (`attempts: 5`, exponential `2000ms`), `removeOnComplete: true`, `removeOnFail: false`, and graceful shutdown.
  - `server/src/config/socket.js`: Socket.IO `Server` initialization helper attaching `@socket.io/redis-adapter` only when `REDIS_URL` is configured, plus graceful shutdown.
  - `server/src/config/redisEmitter.js`: lazy `@socket.io/redis-emitter` wrapper for publishing Socket.IO events from future worker processes.

### Day 10 Stage 3: BullMQ Webhook Processing, Worker & Reconciliation

- **Queue-Aware Webhook Ingestion (`webhook.service.js`, `webhook.controller.js`):**
  - Extracted shared `validateAndParseWebhook()` (HMAC-SHA256 verification, header validation, JSON parsing) and `executeClaimedDelivery()` (fenced transaction preserving lock order `GitHubWebhookDelivery → Project → GitHubInstallation → PipelineExecution`).
  - When `ENABLE_WEBHOOK_QUEUE=false` (default), `processWebhook()` runs identically to before (synchronous HTTP 200).
  - When enabled, `enqueueWebhook()` uses deterministic `jobId = deliveryId`, sets `queuedAt` only after `queue.add()` succeeds (returning HTTP `202`), marks the row `FAILED` (fenced) and returns HTTP `503` on enqueue failure, and handles unqueued `RECEIVED` (`queuedAt = null`) rows by inspecting `queue.getJob(deliveryId)` (healing `queuedAt` if queued/active, or failing closed with `503` if Redis is unavailable).
- **Dedicated Worker & Lease Heartbeat (`server/worker/webhookProcessor.js`, `server/worker/webhook.worker.js`):**
  - Standalone worker entrypoint (`npm run worker:webhooks`) refuses to start or connect to Redis when `ENABLE_WEBHOOK_QUEUE=false`, and shuts down gracefully on `SIGINT`/`SIGTERM`.
  - Acquires an execution lease via `acquireWorkerLease()` (`processingStartedAt`, `updatedAt`) with `OR: [{ processingStartedAt: null }, { updatedAt: { lte: staleCutoff } }]`.
  - Renews leases on an interval (`30s`) using exact `updatedAt = currentLeaseTimestamp` fencing, stops and awaits any in-flight heartbeat **before** entering `executeClaimedDelivery()`, and aborts without domain mutations if the lease is lost.
  - Transient errors with attempts remaining release the lease (`processingStartedAt = null`) so BullMQ retries can run immediately before the 2-minute timeout; exhausted attempts or permanent 4xx errors (excluding 409/429) transition to `FAILED` (fenced) and throw `UnrecoverableError` for permanent errors; hard crashes leave the lease intact for stale-lease recovery.
- **Bounded Queue-State-Aware Reconciliation (`server/worker/reconcileWebhooks.js`):**
  - Queries bounded batches (`take: 50`) of `RECEIVED` records matching: `queuedAt = null` past `30s`, `queuedAt != null` with no worker lease past `60s`, or expired processing leases past `2m`.
  - Never touches legitimate `waiting`/`delayed`/`prioritized`/`waiting-children` backlog or `active` jobs; heals `queuedAt` when a queued job exists with `queuedAt = null`; removes dead `failed` (or stale `completed`) BullMQ jobs before marking `FAILED`; marks missing Redis jobs recoverably `FAILED` (requiring manual GitHub redelivery if Redis lost the job after HTTP `202`).
  - Stops cleanly without mutating DB rows if Redis is unavailable.

### Day 10 Stage 4: Socket.IO Authentication, Project Rooms & Real-Time Events

- **HTTP Server & Graceful Shutdown (`server/src/server.js`, `server/src/config/socket.js`):**
  - Switched `app.listen()` to `http.createServer(app)` and attached Socket.IO via `initSocketServer(server)`.
  - Attaches `@socket.io/redis-adapter` only when `REDIS_URL` is configured; runs cleanly in-memory with zero Redis dependency when unconfigured.
  - Shutdown closes Socket.IO, Redis adapter/emitter/queue clients, the HTTP server, and Prisma in order.
- **JWT Handshake Auth & Scoped Room Authorization (`server/src/config/socket.js`):**
  - Authenticates handshakes (`handshake.auth.token` or `Authorization: Bearer`) using existing `verifyAccessToken()` (signature, issuer, audience, expiry) and loads the user from PostgreSQL with `SAFE_USER_SELECT`.
  - Stores only `{ id, name, role }` in `socket.data.user`; never trusts client-supplied user IDs or roles.
  - Auto-joins `user:<userId>` on connect. `project:join` validates UUID format and verifies `ProjectMember` in PostgreSQL before joining `project:<projectId>`; `SUPER_ADMIN` does **not** bypass membership checks, and no arbitrary room-join event exists.
- **Post-Commit Targeted Eviction & Broadcasts (`server/src/config/realtime.js`, `project.service.js`, `webhook.service.js`):**
  - `removeMember()` calls `publishProjectAccessRevoked()` **after** the DB transaction commits: `in('user:' + targetUserId).socketsLeave('project:' + projectId)` plus `project:access-revoked` to `user:<targetUserId>`, leaving the user connected for other projects and leaving other members unaffected.
  - `dispatchWorkflowRunEvent()` attaches `realtimeEvent` only on actual `created` / `rerun_updated` / `updated` execution mutations (never on ignored, stale, duplicate terminal, or regression-prevented deliveries).
  - `executeClaimedDelivery()` publishes allowlisted `pipeline:execution-updated` strictly **after** commit using `getSocketServer()` or `@socket.io/redis-emitter` (for separate worker processes). No tokens, payloads, secrets, or sensitive user data are broadcast.

---

## 11. Day 11 Stage 2: Applications, Environments & Deployment Schema Evolution

- **Hierarchy (`Application → Environment → Deployment`):**
  - `Project` owns multiple `Application` records (`@@unique([projectId, slug])`), each owning multiple `Environment` records (`DEVELOPMENT`, `STAGING`, `PRODUCTION`; `@@unique([applicationId, name])`).
  - `Environment` stores external deployment URLs, health-check URLs, and last-known health metadata (`UNKNOWN | HEALTHY | UNHEALTHY`, status code, timestamp).
- **Backward Compatibility via Nullable Columns:**
  - Extended existing `Deployment` strictly with nullable columns (`applicationId`, `environmentId`, `triggeredById`, `rollbackOfId`, `rollbackReason`, `completedAt`) and kept every existing column intact—including the legacy string `environment` field—so pre-existing rows remain valid with `NULL` values.
- **Foreign-Key Delete Behavior & Audit Preservation:**
  - Structural ownership (`Application → Project`, `Environment → Application`) uses `ON DELETE CASCADE`.
  - Historical deployment references (`applicationId`, `environmentId`, `triggeredById`, `rollbackOfId`) use `ON DELETE SET NULL` so deleting an environment, application, or user never destroys deployment history or breaks self-referencing rollback chains.
- **Additive Migration Safety:**
  - Generated migration `20261226083543_add_applications_environments_deployments` with `--create-only` first, inspected every SQL statement to verify zero `DROP`/`TRUNCATE`/`DELETE`/rewrite operations, then applied it and verified sync with `prisma migrate status`.

### Day 11 Stage 3: Applications, Environments & SSRF-Safe Health Checks

- **API Architecture & Nested IDOR Prevention (`server/src/modules/applications/`):**
  - Mounted under `/api/projects/:projectId/applications` using `express.Router({ mergeParams: true })`, reusing `authMiddleware`, `validateRequest`, and `requireProjectRole`.
  - Every query is parent-scoped (`application: { projectId }`, `environment: { applicationId, application: { projectId } }`); cross-project IDs return `404` without disclosing existence, and `SUPER_ADMIN` never bypasses project membership.
  - Client input cannot modify `projectId`, `slug` (on PATCH), or health-check result fields (`lastHealthStatus`, `lastHealthCheckedAt`, `lastHealthStatusCode`). Applications and environments are deactivated (`isActive = false`) rather than hard-deleted.
- **SSRF & DNS Rebinding Protection (`healthCheck.util.js`, zero new dependencies):**
  - Uses Node built-in `http`/`https`, `dns`, and `net` with no automatic redirect following (`3xx` treated as `UNHEALTHY`), `agent: false` (no proxy/pool reuse), strict `5s` timeout, and `64 KB` response byte limit.
  - Rejects non-HTTP(S) schemes, embedded URL credentials, `localhost`/`.local`/`.internal`/metadata hostnames, and every blocked IPv4/IPv6 range (loopback, unspecified, RFC1918, CGNAT, link-local/metadata, multicast, reserved, ULA, IPv4-mapped IPv6, NAT64).
  - Resolves all DNS records (`all: true, verbatim: true`), rejects if *any* record is blocked, and pins the already-validated IP directly via a custom `lookup` callback so no second DNS resolution (rebinding) can occur while preserving TLS SNI and the `Host` header.
  - Persists only `lastHealthStatus`, `lastHealthCheckedAt`, and `lastHealthStatusCode`—never response bodies, headers, full URLs, or internal IP/DNS error details.

### Day 11 Stage 4: Deployment Management, History & Rollback Tracking

- **Deployment APIs & Legacy Compatibility (`server/src/modules/deployments/`):**
  - Mounted under `/api/projects/:projectId/deployments` (`POST /` `MEMBER`, `GET /` `VIEWER`, `GET /:deploymentId` `VIEWER`, `PATCH /:deploymentId/status` `MEMBER`, `POST /:deploymentId/rollback` `ADMIN`).
  - Links optionally to `Application`, `Environment`, and `PipelineExecution` without duplicating CI metadata (`runNumber`, `branch`, `htmlUrl` are joined at read time). Copies `Environment.name` into the legacy `Deployment.environment` string when `environmentId` is supplied, keeping older deployments readable.
  - Every query is scoped to `:projectId`; `SUPER_ADMIN` never bypasses project membership; forbidden client fields (`projectId`, `triggeredById`, `rollbackOfId`, `status`, `completedAt`) are rejected with `400`.
- **Transaction-Safe Status Transitions & Atomic Rollback Tracking:**
  - `PATCH /status` locks the row with `SELECT ... FOR UPDATE`, enforces `PENDING → IN_PROGRESS → SUCCESS | FAILURE` (terminal states immutable), sets `completedAt` on terminal transitions, and sets `deployedAt` on `SUCCESS` if unset.
  - `POST /:deploymentId/rollback` locks the target `SUCCESS` deployment row `FOR UPDATE`, rejects nested rollbacks, duplicate active (`PENDING`/`IN_PROGRESS`) rollbacks, and already-succeeded rollbacks, and creates a `PENDING` rollback record (`rollbackOfId`) while leaving the original deployment in `SUCCESS`.
  - Only when the rollback record transitions to `SUCCESS` does the same database transaction lock and atomically update the original deployment to `ROLLED_BACK`; if the rollback transitions to `FAILURE`, the original remains `SUCCESS`.
  - Every deployment mutation writes a corresponding `AuditLog` record (`DEPLOYMENT_CREATED`, `DEPLOYMENT_STATUS_UPDATED`, `DEPLOYMENT_ROLLBACK_REQUESTED`, `DEPLOYMENT_ROLLBACK_SUCCEEDED`, `DEPLOYMENT_ROLLBACK_FAILED`) in the same transaction.

---

## 12. Day 12: Monitoring, Incidents & Observability

### Day 12 Stage 3: Incident Management & Observability Summary APIs

- **Incident Module (`server/src/modules/incidents/`):**
  - Mounted under `/api/projects/:projectId/incidents` (`POST /` `MEMBER`, `GET /` `VIEWER`, `GET /:incidentId` `VIEWER`, `PATCH /:incidentId` `MEMBER`, `POST /:incidentId/acknowledge` `MEMBER`, `POST /:incidentId/resolve` `MEMBER`).
  - Manual incidents default to `source: MANUAL` and `status: OPEN`; client-supplied `status`, `source`, `dedupeKey`, actor IDs, and timestamps are rejected with `400`.
  - Every optional linked resource (`applicationId`, `environmentId`, `deploymentId`, `executionId`) is verified to belong to `:projectId` (`404` otherwise); `SUPER_ADMIN` never bypasses project membership.
- **Lifecycle, Concurrency & Transactional Consistency:**
  - `UPDATE`, `ACKNOWLEDGE` (`OPEN → ACKNOWLEDGED`), and `RESOLVE` (`OPEN | ACKNOWLEDGED → RESOLVED`) lock the row with `SELECT ... FOR UPDATE` inside `prisma.$transaction`, verify state, and apply a conditional `updateMany` matching the locked status (`409` on invalid/concurrent transitions). `RESOLVED` is terminal.
  - Every incident mutation atomically writes both a chronological `IncidentEvent` (`CREATED`, `UPDATED`, `ACKNOWLEDGED`, `RESOLVED`) and an `AuditLog` entry (`INCIDENT_CREATED`, `INCIDENT_UPDATED`, `INCIDENT_ACKNOWLEDGED`, `INCIDENT_RESOLVED`) in the same transaction.
- **Observability Summary (`GET /api/projects/:projectId/observability/summary`):**
  - Uses Prisma `groupBy` database aggregation (no full-table reads) scoped strictly to `:projectId`, returning active `OPEN`/`ACKNOWLEDGED` incident counts by severity, `Environment` health status counts, and `recentDeployments`/`recentExecutions` status counts over a documented 7-day window (`window.days = 7`).

### Day 12 Stage 4: Automatic Incidents, In-App Notifications & Realtime Events

- **Automatic Incident Triggers & Row-Locked Deduplication (`ensureAutoIncidentInTx`):**
  - Because `[dedupeKey, status]` is a non-unique index, deduplication serializes on the monitored resource row (`SELECT ... FOR UPDATE` on `Environment`, `Deployment`, or `PipelineExecution`) before checking for an existing `OPEN` / `ACKNOWLEDGED` incident. Historical `RESOLVED` incidents are never reopened.
  - **Health checks (`HEALTH_CHECK`):** Runs best-effort *after* the external HTTP check finishes and `UNHEALTHY` is persisted (`dedupeKey = env:<envId>:unhealthy`). Healthy checks never auto-resolve incidents.
  - **Deployments (`DEPLOYMENT_FAILURE`):** Runs inside `updateDeploymentStatus()` when transitioning to `FAILURE` (`dedupeKey = dep:<deploymentId>:failed`).
  - **Pipeline executions (`PIPELINE_FAILURE`):** Runs inside `dispatchWorkflowRunEvent()` strictly when `incomingStatus === 'FAILURE'` and the row actually changed (ignoring duplicate/stale/non-terminal webhook deliveries); preserves lock order `GitHubWebhookDelivery → Project → GitHubInstallation → PipelineExecution → Incident` (`dedupeKey = exec:<execId>:attempt:<runAttempt>:failed`).
- **Database-Backed In-App Notifications (`/api/notifications`):**
  - `GET /`, `GET /unread-count`, `PATCH /:notificationId/read`, `POST /read-all` — all strictly scoped to `req.user.id`.
  - Created transactionally for active `ProjectMember` rows on incident open/ack/resolve; manual actions exclude `actorUserId`, while automated incidents notify all members with `actorId: null`.
- **Realtime Events (`server/src/config/realtime.js`):**
  - Allowlisted project-scoped events (`incident:created`, `incident:updated`, `incident:acknowledged`, `incident:resolved` → `project:<projectId>`) and user-scoped notification events (`notification:created`, `notification:read` → `user:<userId>`) emitted strictly **after** DB commit via Socket.IO or `@socket.io/redis-emitter` (best-effort; never roll back committed DB state).

### Known Limitations (Day 12 MVP)

1. **No scheduled uptime monitoring:** Environment health checks currently run on demand via `POST /api/projects/:projectId/applications/:applicationId/environments/:environmentId/health-check`. There is no continuous or scheduled monitoring scheduler yet.
2. **Pipeline incident deduplication is attempt-level:** The dedupe key (`exec:<executionId>:attempt:<runAttempt>:failed`) scopes deduplication to each GitHub workflow run attempt. A failed rerun (`runAttempt = 2`) can create another active incident even if an earlier incident for the same `PipelineExecution` remains `OPEN` or `ACKNOWLEDGED`. This is intentional so each distinct failed attempt retains its own lifecycle and audit trail while duplicate webhooks for the same attempt remain deduplicated.
3. **In-app notifications only:** Notifications are persisted in PostgreSQL and delivered in real time over Socket.IO. External providers (email, Slack) are not implemented.

### Day 12 Interview Questions & Answers

1. **How does the incident lifecycle work and why is `RESOLVED` terminal?**
   - Incidents move `OPEN → ACKNOWLEDGED → RESOLVED`, or directly `OPEN → RESOLVED` for fast triage. Every mutation acquires `SELECT ... FOR UPDATE`, checks current state, and performs a conditional `updateMany` matching the locked status (`409` on invalid or concurrent transitions). Making `RESOLVED` terminal preserves an immutable post-incident record; recurring failures open a new incident rather than rewriting history.
2. **Why can't you rely on a non-unique `[dedupeKey, status]` index for automatic incident deduplication?**
   - A non-unique index only speeds up lookups—it does not prevent two concurrent transactions from both seeing "no active incident" and inserting duplicates. DevOpsHub serializes concurrent checks by locking the monitored parent row (`Environment`, `Deployment`, or `PipelineExecution`) with `SELECT ... FOR UPDATE` inside the transaction before checking for an `OPEN`/`ACKNOWLEDGED` incident.
3. **How are `Incident`, `IncidentEvent`, `AuditLog`, and `Notification` kept consistent?**
   - All four writes execute inside the same `prisma.$transaction`. If any write fails, PostgreSQL rolls back the entire mutation so no partial timeline events, audit logs, or notifications are orphaned. Socket.IO broadcasts happen strictly *after* commit so a transient realtime error never rolls back committed database state.
4. **How does Socket.IO isolate project updates from private notifications?**
   - Authenticated sockets auto-join `user:<userId>` and can only join `project:<projectId>` after a live `ProjectMember` check (`SUPER_ADMIN` does not bypass membership). Incident updates (`incident:*`) emit allowlisted fields to `project:<projectId>`, while private notifications (`notification:created`, `notification:read`) emit strictly to `user:<userId>`. Separate worker processes publish through `@socket.io/redis-emitter`.
5. **How does the observability summary stay efficient as history grows?**
   - `GET /api/projects/:projectId/observability/summary` runs four parallel Prisma `groupBy` aggregations scoped strictly to `:projectId` instead of loading rows into memory. Active incidents exclude `RESOLVED`, and `recentDeployments`/`recentExecutions` are bounded by a documented 7-day window (`createdAt >= windowStart`).
6. **What are the current limitations and natural future improvements?**
   - Health checks are on-demand (future: BullMQ repeatable uptime checks), notifications are in-app only (future: email/Slack adapters), and pipeline dedupe is per run attempt (intentional for per-attempt audit history, though execution-level grouping could be added as a view or option).

---

## 13. Day 13: Backend Integration, Reliability & Security Hardening

- **Interactive Transaction Timeout Alignment (`project.service.js`, `admin.service.js`):**
  - Updated `removeMember()`, `transferOwnership()`, and `updateUserPlatformRole()` to pass `{ maxWait: 10000, timeout: 15000 }`, matching `deployment`, `incident`, and `webhook` services.
  - Prevents spurious `P2028` failures when row-locked concurrent transactions run across remote Neon PostgreSQL latency (`5.2s–8.0s` previously exceeded Prisma's default `5000ms` timeout).
- **Transient Database Error Mapping (`errorHandler.js`):**
  - Mapped Prisma `P2028` (expired interactive transaction) and `PrismaClientInitializationError` (database unreachable/initializing) to **`503 Service Unavailable`** with safe generic messages (never leaking DB URIs, credentials, or stack traces).
  - Genuine client/constraint errors (`P2002`/`P2003` → `409`, `P2025` → `404`, `SyntaxError` → `400`, `AppError`) retain their exact status codes.
- **Minimal HTTP Security Headers (`app.js`, zero new dependencies):**
  - Added lightweight middleware setting `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin` on normal and error responses.
  - Deferred `Content-Security-Policy` until Day 14 frontend requirements are finalized so it does not break legitimate frontend assets.
- **Regression Coverage Additions (`server/scripts/`):**
  - `test-backend-hardening.js` (`test:hardening`): verifies error mappings without secret leaks, transaction timeout options on all 3 services, security headers on `200`/`404`, and CORS preservation.
  - `test-auth.js` (`test:auth`): verifies full HTTP lifecycle (`register → login → /me → CSRF checks → refresh rotation & reuse rejection → logout & revoked reuse rejection`).
  - `test-incidents.js` (`PASS 5`): adds `VIEWER` `403` checks on `PATCH`/ack/resolve, concurrent ack-vs-resolve consistency, empty-project observability zero counts, and 8-day-old record exclusion from the 7-day window.
  - `test-notifications-auto-incidents.js` (`PASS 3`): verifies failed pipeline rerun (`runAttempt = 2`) creates a distinct attempt-level incident without altering attempt `1`.
- **Frontend-Ready API Reference (`docs/api-reference.md`):**
  - Documents every implemented REST endpoint, RBAC requirement, pagination/error envelope, auth/CSRF flow, security header, and Socket.IO event contract.
- **Explicitly Deferred (Not Implemented in Day 13):**
  - Structured JSON logging / `X-Request-Id`, Redis-backed rate limiting store, live Redis/BullMQ smoke test, scheduled uptime monitoring, email/Slack notifications, and `npm audit` transitive dependency triage.

### Day 13 Interview Questions & Answers

1. **Why map `P2028` and `PrismaClientInitializationError` to `503` instead of leaving them as `500`?**
   - `500` signals an unexpected server bug; `503 Service Unavailable` accurately signals a transient database/infrastructure condition that clients and retry policies can safely retry—while hiding internal DB connection details.
2. **Why add `X-Content-Type-Options`, `X-Frame-Options`, and `Referrer-Policy` without a CSP yet?**
   - Those three headers immediately mitigate MIME-sniffing, clickjacking, and referrer leakage with zero frontend breakage risk. A strict CSP depends on the final frontend asset/origin strategy (Day 14+).
3. **Why keep `test:auth` focused on HTTP cookie rotation and CSRF?**
   - Refresh-token auth combines cookies, rotation, DB hashing, and Origin/Referer CSRF checks; testing the full HTTP flow end-to-end catches contract regressions that isolated unit tests miss.
