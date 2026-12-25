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
