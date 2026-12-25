/**
 * Repeatable Day 6 project ownership & access isolation authorization tests.
 *
 * Required environment variables (loaded from server/.env or process.env):
 *   - DATABASE_URL (PostgreSQL connection string)
 *   - JWT_ACCESS_SECRET (optional for this script; uses a temporary in-memory secret if unset)
 *
 * Run:
 *   npm run test:authz --prefix server
 *
 * Safety: Creates uniquely tagged temporary records and deletes only those
 * records in finally. Never prints credentials or secrets.
 */

const assert = require('assert');
const crypto = require('crypto');
const http = require('http');

if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
  process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
}
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const app = require('../src/app');
const { prisma } = require('../src/config/prisma');
const { signAccessToken } = require('../src/utils/jwt');

function request(server, { method, path, token = null, body = null }) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const payload = body !== null ? JSON.stringify(body) : null;
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      { hostname: '127.0.0.1', port: addr.port, path, method, headers },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(data);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function assertOwnershipInvariant(projectId) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, userId: true },
  });
  assert.ok(project, 'Project must exist when checking ownership invariant');

  const canonicalMember = await prisma.projectMember.findUnique({
    where: {
      projectId_userId: {
        projectId,
        userId: project.userId,
      },
    },
    select: { role: true },
  });
  assert.ok(canonicalMember, 'Project.userId must have a ProjectMember row');
  assert.strictEqual(
    canonicalMember.role,
    'OWNER',
    'Project.userId must always have ProjectMember.role = OWNER'
  );
  return project;
}

async function run() {
  const server = app.listen(0);
  const tag = `authz_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];
  const createdProjectIds = [];
  const createdInstallationIds = [];

  try {
    const createUser = async (label, role = 'USER') => {
      const user = await prisma.user.create({
        data: {
          name: `Test ${label}`,
          email: `${tag}_${label}@devopshub.test`,
          role,
        },
        select: { id: true, email: true, role: true },
      });
      createdUserIds.push(user.id);
      return { ...user, token: signAccessToken({ sub: user.id }) };
    };

    const ownerA = await createUser('ownerA');
    const secondaryOwner = await createUser('owner2');
    const ownerB = await createUser('ownerB');
    const adminA = await createUser('adminA');
    const viewerA = await createUser('viewerA');
    const outsider = await createUser('outsider');
    const superAdmin1 = await createUser('sa1', 'SUPER_ADMIN');
    const superAdmin2 = await createUser('sa2', 'SUPER_ADMIN');

    // Create GitHubInstallation owned by ownerB for cross-user rejection test
    const instB = await prisma.gitHubInstallation.create({
      data: {
        userId: ownerB.id,
        installationId: BigInt(Date.now()) + 1000n,
        accountLogin: `${tag}-org`,
        accountType: 'Organization',
      },
      select: { id: true },
    });
    createdInstallationIds.push(instB.id);

    // 1. Project owner creation & listing
    const createA = await request(server, {
      method: 'POST',
      path: '/api/projects',
      token: ownerA.token,
      body: {
        name: 'Project A',
        repoFullName: `${tag}/project-a`,
        githubRepoId: String(BigInt(Date.now()) * 100n + 1n),
      },
    });
    assert.strictEqual(createA.status, 201);
    const projectAId = createA.json.data.project.id;
    createdProjectIds.push(projectAId);
    assert.strictEqual(createA.json.data.project.myRole, 'OWNER');
    await assertOwnershipInvariant(projectAId);

    const createB = await request(server, {
      method: 'POST',
      path: '/api/projects',
      token: ownerB.token,
      body: {
        name: 'Project B',
        repoFullName: `${tag}/project-b`,
        githubRepoId: String(BigInt(Date.now()) * 100n + 2n),
      },
    });
    assert.strictEqual(createB.status, 201);
    const projectBId = createB.json.data.project.id;
    createdProjectIds.push(projectBId);
    console.log('PASS 1: Project owner creation & invariant verified');

    // 2. Project member isolation
    const listA = await request(server, { method: 'GET', path: '/api/projects', token: ownerA.token });
    assert.strictEqual(listA.status, 200);
    assert.ok(listA.json.data.projects.some((p) => p.id === projectAId));
    assert.ok(!listA.json.data.projects.some((p) => p.id === projectBId));

    const outsiderGet = await request(server, {
      method: 'GET',
      path: `/api/projects/${projectAId}`,
      token: outsider.token,
    });
    assert.strictEqual(outsiderGet.status, 404);
    console.log('PASS 2: Project member isolation verified');

    // Add members to A and B
    const addMember = async (projId, tok, userId, role) =>
      request(server, {
        method: 'POST',
        path: `/api/projects/${projId}/members`,
        token: tok,
        body: { userId, role },
      });

    const mAdminA = await addMember(projectAId, ownerA.token, adminA.id, 'ADMIN');
    assert.strictEqual(mAdminA.status, 201);
    const mViewerA = await addMember(projectAId, ownerA.token, viewerA.id, 'VIEWER');
    assert.strictEqual(mViewerA.status, 201);
    const mSecondaryOwner = await addMember(projectAId, ownerA.token, secondaryOwner.id, 'OWNER');
    assert.strictEqual(mSecondaryOwner.status, 201);
    const mOutsiderInB = await addMember(projectBId, ownerB.token, outsider.id, 'VIEWER');
    assert.strictEqual(mOutsiderInB.status, 201);
    const memberIdInB = mOutsiderInB.json.data.member.id;

    // 3. Cross-project member IDOR on PATCH & DELETE
    const idorPatch = await request(server, {
      method: 'PATCH',
      path: `/api/projects/${projectAId}/members/${memberIdInB}`,
      token: adminA.token,
      body: { role: 'MEMBER' },
    });
    assert.strictEqual(idorPatch.status, 404);

    const idorDelete = await request(server, {
      method: 'DELETE',
      path: `/api/projects/${projectAId}/members/${memberIdInB}`,
      token: adminA.token,
    });
    assert.strictEqual(idorDelete.status, 404);
    console.log('PASS 3: Cross-project member IDOR blocked (404)');

    // 4. Cross-user installationId rejection during project creation
    const crossInst = await request(server, {
      method: 'POST',
      path: '/api/projects',
      token: ownerA.token,
      body: {
        name: 'Cross Inst Project',
        repoFullName: `${tag}/cross-inst`,
        githubRepoId: String(BigInt(Date.now()) * 100n + 3n),
        installationId: instB.id,
      },
    });
    assert.strictEqual(crossInst.status, 404);
    console.log('PASS 4: Cross-user installationId rejected (404)');

    // 5 & 6. Canonical owner demotion & removal prevented even when secondary OWNER exists
    const canonicalMemberRow = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: projectAId, userId: ownerA.id } },
      select: { id: true },
    });

    const demoteCanonical = await request(server, {
      method: 'PATCH',
      path: `/api/projects/${projectAId}/members/${canonicalMemberRow.id}`,
      token: ownerA.token,
      body: { role: 'ADMIN' },
    });
    assert.strictEqual(demoteCanonical.status, 409);
    await assertOwnershipInvariant(projectAId);
    console.log('PASS 5: Canonical owner demotion blocked (409)');

    const removeCanonical = await request(server, {
      method: 'DELETE',
      path: `/api/projects/${projectAId}/members/${canonicalMemberRow.id}`,
      token: secondaryOwner.token,
    });
    assert.strictEqual(removeCanonical.status, 409);
    await assertOwnershipInvariant(projectAId);
    console.log('PASS 6: Canonical owner removal blocked (409)');

    // 7. Secondary owner cannot transfer ownership
    const secTransfer = await request(server, {
      method: 'POST',
      path: `/api/projects/${projectAId}/transfer-ownership`,
      token: secondaryOwner.token,
      body: { newOwnerUserId: viewerA.id },
    });
    assert.strictEqual(secTransfer.status, 403);
    await assertOwnershipInvariant(projectAId);
    console.log('PASS 7: Secondary owner cannot transfer ownership (403)');

    // 8 & 9. Canonical owner can transfer ownership & invariant holds
    const transfer = await request(server, {
      method: 'POST',
      path: `/api/projects/${projectAId}/transfer-ownership`,
      token: ownerA.token,
      body: { newOwnerUserId: adminA.id },
    });
    assert.strictEqual(transfer.status, 200);
    assert.strictEqual(transfer.json.data.project.userId, adminA.id);
    await assertOwnershipInvariant(projectAId);
    console.log('PASS 8 & 9: Canonical owner transferred ownership and invariant holds');

    // 10. Project member response does not expose platform role or secrets
    const membersRes = await request(server, {
      method: 'GET',
      path: `/api/projects/${projectAId}/members`,
      token: viewerA.token,
    });
    assert.strictEqual(membersRes.status, 200);
    for (const m of membersRes.json.data.members) {
      assert.strictEqual('role' in m.user, false, 'Platform role must not be exposed');
      assert.strictEqual('passwordHash' in m.user, false);
      assert.strictEqual('refreshTokens' in m.user, false);
      assert.strictEqual('githubUserId' in m.user, false);
    }
    console.log('PASS 10: Project member user projection excludes platform role & secrets');

    // 11. Project update cannot mass-assign userId or installationId
    const massAssign = await request(server, {
      method: 'PATCH',
      path: `/api/projects/${projectAId}`,
      token: adminA.token,
      body: { name: 'Renamed Project A', userId: outsider.id, installationId: instB.id },
    });
    assert.strictEqual(massAssign.status, 200);
    assert.strictEqual(massAssign.json.data.project.name, 'Renamed Project A');
    assert.strictEqual(massAssign.json.data.project.userId, adminA.id);
    assert.strictEqual(massAssign.json.data.project.installationId, null);
    console.log('PASS 11: Project update ignores mass-assigned userId & installationId');

    // 12. Concurrent ownership operations preserve a valid canonical owner
    const newCanonicalMember = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: projectAId, userId: adminA.id } },
      select: { id: true },
    });
    const [r1, r2, r3] = await Promise.all([
      request(server, {
        method: 'PATCH',
        path: `/api/projects/${projectAId}/members/${newCanonicalMember.id}`,
        token: secondaryOwner.token,
        body: { role: 'VIEWER' },
      }),
      request(server, {
        method: 'DELETE',
        path: `/api/projects/${projectAId}/members/${newCanonicalMember.id}`,
        token: secondaryOwner.token,
      }),
      request(server, {
        method: 'POST',
        path: `/api/projects/${projectAId}/transfer-ownership`,
        token: adminA.token,
        body: { newOwnerUserId: viewerA.id },
      }),
    ]);
    assert.ok(
      r1.status === 409 || r1.status === 200,
      `Expected demote status 200 or 409 depending on lock order, got ${r1.status}`
    );
    assert.ok(
      r2.status === 409 || r2.status === 200,
      `Expected remove status 200 or 409 depending on lock order, got ${r2.status}`
    );
    assert.strictEqual(r3.status, 200);
    await assertOwnershipInvariant(projectAId);
    console.log(
      `PASS 12: Concurrent ownership mutations preserve canonical owner invariant ([${r1.status},${r2.status},${r3.status}])`
    );

    // 13. Concurrent SUPER_ADMIN demotions preserve at least one active SUPER_ADMIN
    const preExistingSuperAdminCount = await prisma.user.count({
      where: {
        role: 'SUPER_ADMIN',
        id: { notIn: [superAdmin1.id, superAdmin2.id] },
      },
    });
    const [sa1Res, sa2Res] = await Promise.all([
      request(server, {
        method: 'PATCH',
        path: `/api/admin/users/${superAdmin2.id}/role`,
        token: superAdmin1.token,
        body: { role: 'USER' },
      }),
      request(server, {
        method: 'PATCH',
        path: `/api/admin/users/${superAdmin1.id}/role`,
        token: superAdmin2.token,
        body: { role: 'USER' },
      }),
    ]);
    const allowedSaStatuses = new Set([200, 403, 409]);
    assert.ok(
      allowedSaStatuses.has(sa1Res.status) && allowedSaStatuses.has(sa2Res.status),
      `Unexpected SUPER_ADMIN demotion statuses: [${sa1Res.status},${sa2Res.status}]`
    );
    const totalRemainingSuperAdmins = await prisma.user.count({
      where: { role: 'SUPER_ADMIN' },
    });
    assert.ok(
      totalRemainingSuperAdmins >= 1,
      'At least one active SUPER_ADMIN must remain in the database'
    );
    if (preExistingSuperAdminCount === 0) {
      const testRemaining = await prisma.user.count({
        where: { id: { in: [superAdmin1.id, superAdmin2.id] }, role: 'SUPER_ADMIN' },
      });
      assert.ok(
        testRemaining >= 1,
        'At least one test SUPER_ADMIN must remain when no pre-existing SUPER_ADMIN exists'
      );
    }
    console.log(
      `PASS 13: Concurrent SUPER_ADMIN demotions preserved ${totalRemainingSuperAdmins} active SUPER_ADMIN ([${sa1Res.status},${sa2Res.status}])`
    );

    console.log('\nALL DAY 6 AUTHORIZATION TESTS PASSED!');
  } finally {
    await prisma.auditLog.deleteMany({
      where: { actorId: { in: createdUserIds } },
    }).catch(() => {});
    await prisma.project.deleteMany({
      where: { id: { in: createdProjectIds } },
    }).catch(() => {});
    await prisma.gitHubInstallation.deleteMany({
      where: { id: { in: createdInstallationIds } },
    }).catch(() => {});
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    }).catch(() => {});
    await prisma.$disconnect();
    server.close();
  }
}

run().catch((err) => {
  console.error('AUTHZ TEST FAILED:', err);
  process.exit(1);
});
