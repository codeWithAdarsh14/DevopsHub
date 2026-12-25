# Project-Scoped Resource Authorization Patterns

Every future nested resource under a `Project` must follow this three-step defense-in-depth pattern to prevent IDOR / BOLA vulnerabilities:

1. **Authenticate** the request with `authMiddleware`.
2. **Authorize** project membership and minimum role with `requireProjectRole(minRole)` (never let `SUPER_ADMIN` bypass project membership automatically).
3. **Scope every database query** to the authorized parent `projectId` — never look up or mutate a child record by its `id` alone.

## Required Prisma `where` Patterns

| Resource | Lookup / Mutation Scope | Notes |
| :--- | :--- | :--- |
| **`Pipeline`** | `{ id: pipelineId, projectId }` | Rejects cross-project `pipelineId` with `404`. |
| **`Deployment`** | `{ id: deploymentId, projectId }` | Rejects cross-project `deploymentId` with `404`. |
| **`PipelineExecution`** | `{ id: executionId, pipeline: { projectId } }` | Enforces ownership through the parent `Pipeline`'s `projectId`. |
| **`GitHubInstallation`** | Verify `installation.userId === req.user.id` on link/create, and verify project membership when reading/managing a project's linked installation. | Never allow linking another user's installation ID to a project (return `404`). |

## Ownership & Error Conventions

- Return **`404`** when the user is not a member of the project or when a child ID does not belong to the authorized `projectId` (prevents resource-existence leakage).
- Return **`403`** only after membership is confirmed and the member's `ProjectRole` is insufficient.
- Use explicit safe `select` projections on collaborator user data (never expose platform `role`, `passwordHash`, or `refreshTokens`).
