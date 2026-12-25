/**
 * Repeatable integration tests for Day 9 Stage 4: PipelineExecution Read APIs
 * and GitHub `workflow_run` webhook ingestion.
 *
 * Uses a temporary webhook secret and uniquely tagged temporary database records
 * cleaned up in finally.
 *
 * Run:
 *   npm run test:executions --prefix server
 */

const assert = require('assert');
const crypto = require('crypto');
const http = require('http');

const TEST_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');
if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
  process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
}
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const env = require('../src/config/env');
const app = require('../src/app');
const { prisma } = require('../src/config/prisma');
const { signAccessToken } = require('../src/utils/jwt');
const { mapWorkflowRunStatus } = require('../src/modules/github/webhook.service');

function signBody(rawBody, secret = TEST_WEBHOOK_SECRET) {
  return (
    'sha256=' +
    crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  );
}

function request(server, { method, path, token = null, rawBody = null, headers = {} }) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const buf =
      rawBody !== null
        ? Buffer.isBuffer(rawBody)
          ? rawBody
          : Buffer.from(rawBody, 'utf8')
        : null;
    const reqHeaders = { ...headers };
    if (token) reqHeaders.Authorization = `Bearer ${token}`;
    if (buf !== null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = buf.length;
    }

    const req = http.request(
      { hostname: '127.0.0.1', port: addr.port, path, method, headers: reqHeaders },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(data);
          } catch {}
          resolve({ status: res.statusCode, text: data, json });
        });
      }
    );
    req.on('error', reject);
    if (buf !== null) req.write(buf);
    req.end();
  });
}

async function run() {
  const savedSecret = env.githubWebhookSecret;
  env.githubWebhookSecret = TEST_WEBHOOK_SECRET;

  const server = app.listen(0);
  const tag = `exec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];
  const createdProjectIds = [];
  const createdDeliveryIds = [];

  const base = BigInt(Date.now()) * 1000n;
  const extInstA = base + 1n;
  const extInstSusp = base + 2n;
  const extInstRem = base + 3n;
  const repoAId = base + 10n;
  const repoBId = base + 11n;
  const wfAId = base + 20n;
  const wfInactiveId = base + 21n;
  const wfBId = base + 22n;

  const mkDeliveryId = (label) => {
    const id = `${tag}_${label}`;
    createdDeliveryIds.push(id);
    return id;
  };

  const sendWorkflowRun = async (deliveryLabel, action, bodyObj) => {
    const raw = JSON.stringify({ action, ...bodyObj });
    return request(server, {
      method: 'POST',
      path: '/api/github/webhooks',
      rawBody: raw,
      headers: {
        'X-Hub-Signature-256': signBody(raw),
        'X-GitHub-Delivery': mkDeliveryId(deliveryLabel),
        'X-GitHub-Event': 'workflow_run',
      },
    });
  };

  try {
    // 1. Unit tests for all approved status/conclusion mappings
    assert.strictEqual(mapWorkflowRunStatus('queued', null), 'QUEUED');
    assert.strictEqual(mapWorkflowRunStatus('waiting', null), 'QUEUED');
    assert.strictEqual(mapWorkflowRunStatus('pending', null), 'QUEUED');
    assert.strictEqual(mapWorkflowRunStatus('requested', null), 'QUEUED');
    assert.strictEqual(mapWorkflowRunStatus('in_progress', null), 'IN_PROGRESS');
    assert.strictEqual(mapWorkflowRunStatus('completed', 'success'), 'SUCCESS');
    assert.strictEqual(mapWorkflowRunStatus('completed', 'failure'), 'FAILURE');
    assert.strictEqual(mapWorkflowRunStatus('completed', 'timed_out'), 'FAILURE');
    assert.strictEqual(mapWorkflowRunStatus('completed', 'startup_failure'), 'FAILURE');
    assert.strictEqual(mapWorkflowRunStatus('completed', 'action_required'), 'FAILURE');
    assert.strictEqual(mapWorkflowRunStatus('completed', 'cancelled'), 'CANCELLED');
    assert.strictEqual(mapWorkflowRunStatus('completed', 'skipped'), 'CANCELLED');
    assert.strictEqual(mapWorkflowRunStatus('completed', 'stale'), 'CANCELLED');
    assert.strictEqual(mapWorkflowRunStatus('completed', 'custom_unknown_failure'), 'FAILURE');
    assert.strictEqual(mapWorkflowRunStatus('unknown_status', null), null);
    assert.strictEqual(mapWorkflowRunStatus('completed', null), null);
    console.log('PASS 1: All approved workflow_run status/conclusion mappings verified');

    // Seed users, installations, projects, pipelines
    const createUser = async (label, role = 'USER') => {
      const u = await prisma.user.create({
        data: { name: `EX ${label}`, email: `${tag}_${label}@devopshub.test`, role },
        select: { id: true },
      });
      createdUserIds.push(u.id);
      return { id: u.id, token: signAccessToken({ sub: u.id }) };
    };

    const ownerA = await createUser('ownerA');
    const viewerA = await createUser('viewerA');
    const ownerB = await createUser('ownerB');
    const superAdmin = await createUser('superAdmin', 'SUPER_ADMIN');

    const instA = await prisma.gitHubInstallation.create({
      data: { userId: ownerA.id, installationId: extInstA, accountLogin: `${tag}-a`, accountType: 'Organization' },
    });
    const instSusp = await prisma.gitHubInstallation.create({
      data: { userId: ownerA.id, installationId: extInstSusp, accountLogin: `${tag}-s`, accountType: 'Organization', suspendedAt: new Date() },
    });
    const instRem = await prisma.gitHubInstallation.create({
      data: { userId: ownerA.id, installationId: extInstRem, accountLogin: `${tag}-r`, accountType: 'Organization', removedAt: new Date() },
    });

    const projA = await prisma.project.create({
      data: { userId: ownerA.id, installationId: instA.id, name: 'Exec Proj A', githubRepoId: repoAId, repoFullName: `${tag}/repo-a` },
    });
    createdProjectIds.push(projA.id);
    await prisma.projectMember.createMany({
      data: [
        { projectId: projA.id, userId: ownerA.id, role: 'OWNER' },
        { projectId: projA.id, userId: viewerA.id, role: 'VIEWER' },
      ],
    });

    const projB = await prisma.project.create({
      data: { userId: ownerB.id, name: 'Exec Proj B', githubRepoId: repoBId, repoFullName: `${tag}/repo-b` },
    });
    createdProjectIds.push(projB.id);
    await prisma.projectMember.create({ data: { projectId: projB.id, userId: ownerB.id, role: 'OWNER' } });

    const pipelineA = await prisma.pipeline.create({
      data: { projectId: projA.id, name: 'CI A', githubWorkflowId: wfAId, workflowPath: '.github/workflows/ci.yml', isActive: true },
    });
    const pipelineInactive = await prisma.pipeline.create({
      data: { projectId: projA.id, name: 'Inactive CI', githubWorkflowId: wfInactiveId, workflowPath: '.github/workflows/old.yml', isActive: false },
    });
    const pipelineB = await prisma.pipeline.create({
      data: { projectId: projB.id, name: 'CI B', githubWorkflowId: wfBId, workflowPath: '.github/workflows/ci.yml', isActive: true },
    });

    // 2. Lifecycle: requested (startedAt stays null, never uses created_at) -> in_progress -> completed
    const run1Id = Number(base + 100n);
    const runStartedIso = '2026-12-25T10:00:00.000Z';
    const runCompletedIso = '2026-12-25T10:02:30.000Z'; // 150,000 ms later

    const reqRes = await sendWorkflowRun('r1_req', 'requested', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: {
        id: run1Id,
        workflow_id: Number(wfAId),
        run_number: 42,
        run_attempt: 1,
        status: 'queued',
        conclusion: null,
        head_branch: 'main',
        head_sha: 'abc1234',
        event: 'push',
        html_url: `https://github.com/${tag}/repo-a/actions/runs/${run1Id}`,
        created_at: '2026-12-25T09:59:00.000Z',
        run_started_at: null,
      },
    });
    assert.strictEqual(reqRes.status, 200);
    assert.strictEqual(reqRes.json.data.outcome.executionAction, 'created');

    let exec1 = await prisma.pipelineExecution.findUnique({ where: { githubRunId: BigInt(run1Id) } });
    assert.strictEqual(exec1.status, 'QUEUED');
    assert.strictEqual(exec1.startedAt, null, 'startedAt must stay null when run_started_at is absent');
    assert.strictEqual(exec1.completedAt, null);

    // Concurrent requested & in_progress with DIFFERENT deliveryIds for a NEW run2
    const run2Id = Number(base + 101n);
    const [cReq, cProg] = await Promise.all([
      sendWorkflowRun('r2_req', 'requested', {
        installation: { id: Number(extInstA) },
        repository: { id: Number(repoAId) },
        workflow_run: {
          id: run2Id,
          workflow_id: Number(wfAId),
          run_number: 43,
          run_attempt: 1,
          status: 'queued',
          conclusion: null,
          head_branch: 'feat/test',
          head_sha: 'def5678',
          event: 'pull_request',
        },
      }),
      sendWorkflowRun('r2_prog', 'in_progress', {
        installation: { id: Number(extInstA) },
        repository: { id: Number(repoAId) },
        workflow_run: {
          id: run2Id,
          workflow_id: Number(wfAId),
          run_number: 43,
          run_attempt: 1,
          status: 'in_progress',
          conclusion: null,
          head_branch: 'feat/test',
          head_sha: 'def5678',
          event: 'pull_request',
          run_started_at: runStartedIso,
        },
      }),
    ]);
    assert.strictEqual(cReq.status, 200);
    assert.strictEqual(cProg.status, 200);
    const exec2 = await prisma.pipelineExecution.findUnique({ where: { githubRunId: BigInt(run2Id) } });
    assert.strictEqual(exec2.status, 'IN_PROGRESS', 'Concurrent requested/in_progress must settle on IN_PROGRESS');

    // Out-of-order requested (QUEUED) after IN_PROGRESS on same runAttempt -> status_regression_prevented
    const regressQueuedRes = await sendWorkflowRun('r2_ooo_queued', 'requested', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: {
        id: run2Id,
        workflow_id: Number(wfAId),
        run_number: 999,
        run_attempt: 1,
        status: 'queued',
        conclusion: null,
        head_branch: 'should-not-overwrite',
        head_sha: '0000000',
        event: 'schedule',
        run_started_at: null,
      },
    });
    assert.strictEqual(regressQueuedRes.status, 200);
    assert.strictEqual(regressQueuedRes.json.data.outcome.handled, false);
    assert.strictEqual(regressQueuedRes.json.data.outcome.reason, 'status_regression_prevented');
    const exec2After = await prisma.pipelineExecution.findUnique({ where: { githubRunId: BigInt(run2Id) } });
    assert.strictEqual(exec2After.status, 'IN_PROGRESS');
    assert.strictEqual(exec2After.runNumber, 43);
    assert.strictEqual(exec2After.branch, 'feat/test');
    assert.strictEqual(exec2After.commitSha, 'def5678');
    assert.strictEqual(exec2After.triggerEvent, 'pull_request');
    assert.strictEqual(exec2After.startedAt.toISOString(), runStartedIso);
    console.log('PASS 2: requested->in_progress lifecycle, concurrent distinct deliveries, and IN_PROGRESS->QUEUED regression block verified');

    // 3. Complete run1 (timed_out -> FAILURE, raw conclusion preserved)
    const compRes = await sendWorkflowRun('r1_comp', 'completed', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: {
        id: run1Id,
        workflow_id: Number(wfAId),
        run_number: 42,
        run_attempt: 1,
        status: 'completed',
        conclusion: 'timed_out',
        run_started_at: runStartedIso,
        updated_at: runCompletedIso,
      },
    });
    assert.strictEqual(compRes.status, 200);
    exec1 = await prisma.pipelineExecution.findUnique({ where: { githubRunId: BigInt(run1Id) } });
    assert.strictEqual(exec1.status, 'FAILURE');
    assert.strictEqual(exec1.conclusion, 'timed_out');

    // 4. Same-attempt terminal immutability (non-terminal & DIFFERENT terminal rejected)
    const regressNonTerm = await sendWorkflowRun('r1_regress_prog', 'in_progress', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: { id: run1Id, workflow_id: Number(wfAId), run_attempt: 1, status: 'in_progress', conclusion: null },
    });
    assert.strictEqual(regressNonTerm.json.data.outcome.reason, 'terminal_state_protected');

    const regressDiffTerm = await sendWorkflowRun('r1_regress_term', 'completed', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: { id: run1Id, workflow_id: Number(wfAId), run_attempt: 1, status: 'completed', conclusion: 'success' },
    });
    assert.strictEqual(regressDiffTerm.json.data.outcome.reason, 'terminal_state_protected');

    const dupTerm = await sendWorkflowRun('r1_dup_term', 'completed', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: { id: run1Id, workflow_id: Number(wfAId), run_attempt: 1, status: 'completed', conclusion: 'timed_out' },
    });
    assert.strictEqual(dupTerm.json.data.outcome.reason, 'duplicate_terminal_ignored');
    exec1 = await prisma.pipelineExecution.findUnique({ where: { githubRunId: BigInt(run1Id) } });
    assert.strictEqual(exec1.status, 'FAILURE');
    assert.strictEqual(exec1.conclusion, 'timed_out');
    console.log('PASS 3 & 4: Raw conclusion preserved; terminal immutability enforced against non-terminal & different terminal');

    // 5. Higher runAttempt rerun resets cleanly & lower runAttempt ignored
    const rerunRes = await sendWorkflowRun('r1_rerun2', 'in_progress', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: {
        id: run1Id,
        workflow_id: Number(wfAId),
        run_number: 42,
        run_attempt: 2,
        status: 'in_progress',
        conclusion: null,
        run_started_at: '2026-12-25T10:10:00.000Z',
      },
    });
    assert.strictEqual(rerunRes.json.data.outcome.executionAction, 'rerun_updated');
    exec1 = await prisma.pipelineExecution.findUnique({ where: { githubRunId: BigInt(run1Id) } });
    assert.strictEqual(exec1.runAttempt, 2);
    assert.strictEqual(exec1.status, 'IN_PROGRESS');
    assert.strictEqual(exec1.conclusion, null);
    assert.strictEqual(exec1.completedAt, null);

    const staleAttempt = await sendWorkflowRun('r1_stale1', 'completed', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: {
        id: run1Id,
        workflow_id: Number(wfAId),
        run_attempt: 1,
        status: 'completed',
        conclusion: 'success',
      },
    });
    assert.strictEqual(staleAttempt.json.data.outcome.reason, 'stale_attempt');

    // Complete attempt 2 with success so durationMs can be verified (150,000 ms)
    await sendWorkflowRun('r1_rerun2_done', 'completed', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: {
        id: run1Id,
        workflow_id: Number(wfAId),
        run_number: 42,
        run_attempt: 2,
        status: 'completed',
        conclusion: 'success',
        run_started_at: '2026-12-25T10:10:00.000Z',
        completed_at: '2026-12-25T10:12:30.000Z',
      },
    });
    console.log('PASS 5: Higher runAttempt rerun resets cleanly & lower stale attempt ignored');

    // 6. Inactive pipeline, suspended/removed/mismatched installation & repo safely ignored
    const inactiveRes = await sendWorkflowRun('inact', 'requested', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: { id: Number(base + 201n), workflow_id: Number(wfInactiveId), status: 'queued', conclusion: null },
    });
    assert.strictEqual(inactiveRes.json.data.outcome.reason, 'pipeline_inactive');

    const badRepoRes = await sendWorkflowRun('badrepo', 'requested', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoBId) },
      workflow_run: { id: Number(base + 202n), workflow_id: Number(wfAId), status: 'queued', conclusion: null },
    });
    assert.strictEqual(badRepoRes.json.data.outcome.reason, 'repository_mismatch');

    const badInstRes = await sendWorkflowRun('badinst', 'requested', {
      installation: { id: Number(extInstSusp) },
      repository: { id: Number(repoAId) },
      workflow_run: { id: Number(base + 203n), workflow_id: Number(wfAId), status: 'queued', conclusion: null },
    });
    assert.strictEqual(badInstRes.json.data.outcome.reason, 'installation_invalid');

    const badStatusRes = await sendWorkflowRun('badstatus', 'requested', {
      installation: { id: Number(extInstA) },
      repository: { id: Number(repoAId) },
      workflow_run: { id: Number(base + 204n), workflow_id: Number(wfAId), status: 'mystery_state', conclusion: null },
    });
    assert.strictEqual(badStatusRes.json.data.outcome.reason, 'unrecognized_status');

    assert.strictEqual(await prisma.pipelineExecution.count({ where: { pipelineId: pipelineInactive.id } }), 0);
    console.log('PASS 6: Inactive pipeline, mismatched repo/installation, and unrecognized status safely ignored');

    // 7. Read APIs: VIEWER authz, pagination, status filter, durationMs, BigInt serialization, IDOR/BOLA
    const listAll = await request(server, {
      method: 'GET',
      path: `/api/projects/${projA.id}/pipelines/${pipelineA.id}/executions?page=1&limit=1`,
      token: viewerA.token,
    });
    assert.strictEqual(listAll.status, 200);
    assert.strictEqual(listAll.json.data.executions.length, 1);
    assert.strictEqual(listAll.json.data.pagination.totalCount, 2);
    assert.strictEqual(listAll.json.data.pagination.hasNextPage, true);
    assert.strictEqual(typeof listAll.json.data.executions[0].githubRunId, 'string');

    const listSuccess = await request(server, {
      method: 'GET',
      path: `/api/projects/${projA.id}/pipelines/${pipelineA.id}/executions?status=SUCCESS`,
      token: viewerA.token,
    });
    assert.strictEqual(listSuccess.status, 200);
    assert.strictEqual(listSuccess.json.data.executions.length, 1);
    assert.strictEqual(listSuccess.json.data.executions[0].durationMs, 150000);

    const detailOk = await request(server, {
      method: 'GET',
      path: `/api/projects/${projA.id}/pipelines/${pipelineA.id}/executions/${exec2.id}`,
      token: viewerA.token,
    });
    assert.strictEqual(detailOk.status, 200);
    assert.strictEqual(detailOk.json.data.execution.durationMs, null);

    // Non-member SUPER_ADMIN -> 404
    const saRes = await request(server, {
      method: 'GET',
      path: `/api/projects/${projA.id}/pipelines/${pipelineA.id}/executions`,
      token: superAdmin.token,
    });
    assert.strictEqual(saRes.status, 404);

    // Cross-project & cross-pipeline IDOR -> 404
    assert.strictEqual(
      (await request(server, {
        method: 'GET',
        path: `/api/projects/${projB.id}/pipelines/${pipelineB.id}/executions/${exec1.id}`,
        token: ownerB.token,
      })).status,
      404
    );
    assert.strictEqual(
      (await request(server, {
        method: 'GET',
        path: `/api/projects/${projA.id}/pipelines/${pipelineInactive.id}/executions/${exec1.id}`,
        token: ownerA.token,
      })).status,
      404
    );
    console.log('PASS 7: Read APIs enforce VIEWER authz, pagination, filter, durationMs, BigInt serialization, and IDOR (404)');

    console.log('\nALL DAY 9 STAGE 4 PIPELINE EXECUTION TESTS PASSED!');
  } finally {
    env.githubWebhookSecret = savedSecret;
    await prisma.gitHubWebhookDelivery.deleteMany({ where: { deliveryId: { in: createdDeliveryIds } } }).catch(() => {});
    await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    await prisma.$disconnect();
    server.close();
  }
}

run().catch((err) => {
  console.error('PIPELINE EXECUTION TEST FAILED:', err);
  process.exit(1);
});
