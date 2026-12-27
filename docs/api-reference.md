# DevOpsHub API & Real-Time Contract Reference

Source of truth: actual route definitions, middleware, controllers, services, validation schemas, and Socket.IO emitters in `server/src/` (baseline commit `ea52f82` + Day 13 hardening).

---

## 1. Conventions

### Base URL
- REST API: `http://localhost:5000/api` (configured via `VITE_API_BASE_URL`)
- Socket.IO: `http://localhost:5000` (same HTTP server)

### Response Envelope
- **Success:**
  ```json
  { "success": true, "message": "...", "data": { ... } }
  ```
- **Error:**
  ```json
  { "success": false, "message": "...", "errors": null }
  ```
- **BigInt serialization:** All `BigInt` fields (e.g., GitHub IDs) are serialized as strings centrally.

### Security Headers (All Responses)
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- CORS allows `CLIENT_ORIGIN` with `credentials: true`.

### Error Status Codes
- `400` — Validation failure / malformed JSON
- `401` — Missing, invalid, or expired access token / invalid webhook signature / invalid login credentials
- `403` — Insufficient role, CSRF origin/referer failure, or forbidden mutation
- `404` — Resource not found or not accessible within the scoped project/user (prevents IDOR existence disclosure)
- `409` — Unique constraint conflict (`P2002`), relation conflict (`P2003`), or invalid state transition
- `429` — Rate limit exceeded (8-minute window; general API `100`, register `5`, login failures `5`, refresh `10`, webhooks `120`)
- `503` — Transient database unavailability (`P2028`, `PrismaClientInitializationError`), DB readiness failure, or webhook queue unavailable
- `500` — Unexpected server error (internal details hidden when `NODE_ENV=production`)

### Pagination
Paginated list endpoints accept `?page=1&limit=20` (maximum `limit=100`) and return:
```json
{ "pagination": { "page": 1, "limit": 20, "total": 0, "totalPages": 0 } }
```

### RBAC Model
- **Platform roles:** `USER` (default), `SUPER_ADMIN` (required for `/api/admin/*`).
- **Project roles (hierarchical):** `VIEWER < MEMBER < ADMIN < OWNER`.
- **Critical invariant:** `SUPER_ADMIN` does **not** bypass `ProjectMember` checks on any `/api/projects/:projectId/*` route or Socket.IO `project:join`.

---

## 2. Authentication & Session Flow

- **Access token:** Stateless HS256 JWT (`sub: userId`, `iss`, `aud`, default `15m`), passed as `Authorization: Bearer <accessToken>`.
- **Refresh token:** HttpOnly cookie `refreshToken` (`SameSite=Lax`, `Path=/api/auth`, `Secure` in production). Stored hashed (SHA-256) in PostgreSQL and rotated on every `/api/auth/refresh`.
- **CSRF protection:** `/api/auth/refresh` and `/api/auth/logout` enforce `csrfOriginCheck`: untrusted `Origin`, malformed `Referer`, or missing `Origin`/`Referer` in production return `403`.
- **Logout limitation:** Logout revokes the refresh token immediately. Already-issued stateless access tokens remain valid until expiry (matches both HTTP and Socket.IO behavior).

---

## 3. REST API Endpoints

### Health (`/api/health`) — Public, Exempt from `generalApiLimiter`
| Method | Path | Purpose | Statuses |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Process liveness (`status`, `environment`, `timestamp`) | `200` |
| `GET` | `/api/health/ready` | Database readiness (`SELECT 1`) | `200`, `503` |

### Auth (`/api/auth`)
| Method | Path | Auth / Middleware | Body / Cookie | Success |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | `registerLimiter` | `{ name, email, password }` | `201` `{ user, accessToken }` + `refreshToken` cookie |
| `POST` | `/api/auth/login` | `loginLimiter` | `{ email, password }` | `200` `{ user, accessToken }` + `refreshToken` cookie |
| `POST` | `/api/auth/refresh` | `refreshLimiter`, `csrfOriginCheck` | `refreshToken` cookie | `200` `{ user, accessToken }` + rotated cookie |
| `POST` | `/api/auth/logout` | `csrfOriginCheck` | `refreshToken` cookie | `200` (revokes refresh token & clears cookie) |
| `GET` | `/api/auth/me` | `authMiddleware` | Bearer token | `200` `{ user }` |

### Admin (`/api/admin`) — `authMiddleware` + `SUPER_ADMIN`
| Method | Path | Body / Params | Success |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/users` | — | `200` (safe user projection, audited) |
| `GET` | `/api/admin/projects` | — | `200` (project summaries, audited) |
| `GET` | `/api/admin/audit-logs` | — | `200` (latest 100 audit records) |
| `PATCH` | `/api/admin/users/:userId/role` | `{ role: "USER" \| "SUPER_ADMIN" }` | `200` (blocks self-demotion & last `SUPER_ADMIN` removal with `409`) |

### Projects & Members (`/api/projects`) — `authMiddleware`
| Method | Path | Min Role | Body / Notes | Success |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/projects` | Auth | Lists only projects the caller belongs to | `200` |
| `POST` | `/api/projects` | Auth | Create project (optional owned active `installationId`) | `201` |
| `GET` | `/api/projects/:projectId` | `VIEWER` | Project details | `200` |
| `PATCH` | `/api/projects/:projectId` | `ADMIN` | Update project metadata | `200` |
| `DELETE` | `/api/projects/:projectId` | `OWNER` | Delete project | `200` |
| `GET` | `/api/projects/:projectId/members` | `VIEWER` | List members (safe user projection) | `200` |
| `POST` | `/api/projects/:projectId/members` | `ADMIN` | Add member | `201` |
| `PATCH` | `/api/projects/:projectId/members/:memberId` | `ADMIN` | Change role (canonical owner protected `409`) | `200` |
| `DELETE` | `/api/projects/:projectId/members/:memberId` | `ADMIN` | Remove member + post-commit Socket.IO eviction | `200` |
| `POST` | `/api/projects/:projectId/transfer-ownership` | `OWNER` | Canonical owner only (`403` for secondary owner) | `200` |
| `PUT` | `/api/projects/:projectId/repository` | `ADMIN` | Link verified GitHub repository | `200` |
| `DELETE` | `/api/projects/:projectId/repository` | `ADMIN` | Unlink repository | `200` |

### GitHub App & Webhooks (`/api/github`)
| Method | Path | Auth | Notes | Success |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/github/install/url` | `authMiddleware` | Generates GitHub App install URL with DB-backed one-time state | `200` |
| `GET` | `/api/github/install/callback` | One-time `state` | Validates state (`10m` expiry, atomic consume) & links installation | `200` |
| `GET` | `/api/github/installations` | `authMiddleware` | Lists caller's active installations | `200` |
| `GET` | `/api/github/installations/:installationId/repositories` | `authMiddleware` | Paginated repos for owned active installation | `200` |
| `DELETE` | `/api/github/installations/:installationId` | `authMiddleware` | Local disconnect (`removedAt`) + token cache invalidation | `200` |
| `POST` | `/api/github/webhooks` | HMAC-SHA256 (`X-Hub-Signature-256`) | Dedicated `webhookLimiter` & `2mb` raw body. Sync `200` when `ENABLE_WEBHOOK_QUEUE=false`; async `202` / duplicate `200` / Redis error `503` when `true`. | `200` / `202` |

### Pipelines & Executions (`/api/projects/:projectId/pipelines`)
| Method | Path | Min Role | Query / Body | Success |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/` | `ADMIN` | `{ name, githubWorkflowId \| workflowPath, branch? }` (verified against GitHub) | `201` |
| `GET` | `/` | `VIEWER` | List project pipelines | `200` |
| `GET` | `/:pipelineId` | `VIEWER` | Pipeline detail | `200` |
| `PATCH` | `/:pipelineId` | `ADMIN` | `{ name?, branch?, isActive? }` (immutable workflow fields rejected `400`) | `200` |
| `DELETE` | `/:pipelineId` | `ADMIN` | Soft deactivate (`isActive = false`; preserves execution history) | `200` |
| `GET` | `/:pipelineId/executions` | `VIEWER` | `?page&limit&status` (`durationMs` derived at read time) | `200` |
| `GET` | `/:pipelineId/executions/:executionId` | `VIEWER` | Execution detail (`404` on cross-project/pipeline ID) | `200` |

### Applications, Environments & Health Checks (`/api/projects/:projectId/applications`)
| Method | Path | Min Role | Body / Notes | Success |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/` | `ADMIN` | `{ name, slug, description? }` (unique `[projectId, slug]`) | `201` |
| `GET` | `/` | `VIEWER` | List project applications | `200` |
| `GET` | `/:applicationId` | `VIEWER` | Application detail | `200` |
| `PATCH` | `/:applicationId` | `ADMIN` | `{ name?, description?, isActive? }` (`projectId`/`slug` rejected `400`) | `200` |
| `POST` | `/:applicationId/environments` | `ADMIN` | `{ name, type: DEVELOPMENT\|STAGING\|PRODUCTION, url?, healthCheckUrl? }` | `201` |
| `GET` | `/:applicationId/environments` | `VIEWER` | List environments & last-known health | `200` |
| `PATCH` | `/:applicationId/environments/:environmentId` | `ADMIN` | `{ name?, type?, url?, healthCheckUrl?, isActive? }` (health result fields rejected `400`) | `200` |
| `POST` | `/:applicationId/environments/:environmentId/health-check` | `MEMBER` | SSRF-safe GET (`5s` timeout, `64 KB` cap, pinned DNS IP, no redirects); auto-opens `HEALTH_CHECK` incident on `UNHEALTHY` | `200` |

### Deployments (`/api/projects/:projectId/deployments`)
| Method | Path | Min Role | Query / Body | Success |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/` | `MEMBER` | `{ applicationId?, environmentId?, executionId?, environment?, commitSha?, version?, deployedAt? }` (`environmentId` requires `applicationId`) | `201` (`PENDING`) |
| `GET` | `/` | `VIEWER` | `?page&limit&applicationId&environmentId&status` | `200` |
| `GET` | `/:deploymentId` | `VIEWER` | Deployment detail with linked summaries | `200` |
| `PATCH` | `/:deploymentId/status` | `MEMBER` | `{ status: IN_PROGRESS\|SUCCESS\|FAILURE }` (`PENDING → IN_PROGRESS → SUCCESS \| FAILURE`); `FAILURE` auto-opens `DEPLOYMENT_FAILURE` incident; rollback `SUCCESS` atomically marks original `ROLLED_BACK` | `200` |
| `POST` | `/:deploymentId/rollback` | `ADMIN` | `{ reason }` (target must be `SUCCESS`, non-rollback; creates `PENDING` rollback record, never executes rollback) | `201` |

### Incidents (`/api/projects/:projectId/incidents`)
| Method | Path | Min Role | Query / Body | Success |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/` | `MEMBER` | `{ title, description?, severity?, applicationId?, environmentId?, deploymentId?, executionId? }` (`source: MANUAL`, `status: OPEN`) | `201` |
| `GET` | `/` | `VIEWER` | `?page&limit&status&severity&applicationId&environmentId` | `200` |
| `GET` | `/:incidentId` | `VIEWER` | Incident detail with chronological `events` timeline | `200` |
| `PATCH` | `/:incidentId` | `MEMBER` | `{ title?, description?, severity? }` (`409` if `RESOLVED`) | `200` |
| `POST` | `/:incidentId/acknowledge` | `MEMBER` | `OPEN → ACKNOWLEDGED` | `200` |
| `POST` | `/:incidentId/resolve` | `MEMBER` | `{ resolutionSummary? }` (`OPEN \| ACKNOWLEDGED → RESOLVED`, terminal) | `200` |

### Observability (`/api/projects/:projectId/observability`)
| Method | Path | Min Role | Purpose | Success |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/summary` | `VIEWER` | Aggregated `incidents` (`OPEN`/`ACKNOWLEDGED` by severity), `environments` (`HEALTHY`/`UNHEALTHY`/`UNKNOWN`), `recentDeployments`, and `recentExecutions` (7-day window) | `200` |

### Notifications (`/api/notifications`) — `authMiddleware`, Scoped to `req.user.id`
| Method | Path | Query / Params | Success |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/notifications` | `?page&limit&unreadOnly` | `200` |
| `GET` | `/api/notifications/unread-count` | — | `200` `{ unreadCount }` |
| `PATCH` | `/api/notifications/:notificationId/read` | UUID param | `200` (`404` for other users) |
| `POST` | `/api/notifications/read-all` | — | `200` `{ updatedCount }` |

---

## 4. Socket.IO Contract

### Connection & Authentication
- Pass access token via `handshake.auth.token` or `Authorization: Bearer <accessToken>`.
- Verified using `verifyAccessToken()` + live PostgreSQL user lookup (`SAFE_USER_SELECT`). Stores only `{ id, name, role }` in `socket.data.user`.
- On connect, each socket automatically joins `user:<userId>`.
- Cross-instance scaling uses `@socket.io/redis-adapter` (when `REDIS_URL` is configured) and worker publishing uses `@socket.io/redis-emitter`.

### Client → Server Events
| Event | Payload | Ack | Authorization |
| :--- | :--- | :--- | :--- |
| `project:join` | `{ projectId }` | `{ ok: true, projectId }` or `{ ok: false, error }` | Valid UUID + live `ProjectMember` row (`SUPER_ADMIN` cannot bypass) |
| `project:leave` | `{ projectId }` | `{ ok: true, projectId }` or `{ ok: false, error }` | Valid UUID |

No arbitrary room-join event exists.

### Server → Client Events (Allowlisted Payloads, Post-Commit Only)
| Event | Room | Payload Shape |
| :--- | :--- | :--- |
| `pipeline:execution-updated` | `project:<projectId>` | `{ projectId, executionId, pipelineId, status, conclusion, runNumber, runAttempt, branch, startedAt, completedAt, updatedAt }` |
| `incident:created` / `updated` / `acknowledged` / `resolved` | `project:<projectId>` | `{ projectId, incidentId, title, severity, status, source, applicationId, environmentId, deploymentId, executionId, acknowledgedAt, resolvedAt, updatedAt }` |
| `notification:created` | `user:<userId>` | `{ id, projectId, incidentId, type, title, message, readAt, createdAt }` |
| `notification:read` | `user:<userId>` | Single: `{ notificationId, readAt }` · Mark-all: `{ all: true, readAt }` |
| `project:access-revoked` | `user:<userId>` | `{ projectId }` (sent after `socketsLeave('project:' + projectId)`; user stays connected for other projects) |

---

## 5. Known MVP Limitations
- Health checks are on-demand (no scheduled uptime monitor) and do not follow `3xx` redirects (strict SSRF defense).
- Notifications are in-app only (no email/Slack providers).
- Pipeline incident deduplication is per workflow run attempt (`exec:<executionId>:attempt:<runAttempt>:failed`).
- Rate limiters use an in-memory store (single-instance MVP).
- If Redis loses a queued webhook job after HTTP `202`, reconciliation marks it recoverably `FAILED` and manual GitHub redelivery is required.
- No structured JSON logger / `X-Request-Id` middleware yet.
