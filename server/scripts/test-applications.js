const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const { prisma } = require('../src/config/prisma');
const app = require('../src/app');
const { signAccessToken } = require('../src/utils/jwt');
const {
  isBlockedIpAddress,
  parseAndValidateHttpUrl,
  resolveAndValidateTarget,
  performSafeHealthCheck,
} = require('../src/modules/applications/healthCheck.util');
const applicationService = require('../src/modules/applications/application.service');

const TAG = `d11s3-${crypto.randomUUID().slice(0, 8)}`;

async function api(baseUrl, method, path, token, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

function makeMockRequestImpl({ statusCode = 200, chunks = [], delayMs = 0, error = null }) {
  return (options, onResponse) => {
    const req = new EventEmitter();
    req.optionsSeen = options;
    let destroyed = false;
    req.destroy = () => {
      destroyed = true;
    };
    req.end = () => {
      // Verify custom lookup pins the validated address.
      assert.strictEqual(typeof options.lookup, 'function');
      options.lookup(options.hostname, {}, (err, addr) => {
        assert.strictEqual(err, null);
        assert.ok(addr);
      });

      if (error) {
        setImmediate(() => req.emit('error', error));
        return;
      }
      if (delayMs > 0) {
        setTimeout(() => {
          if (!destroyed) req.emit('timeout');
        }, delayMs);
        return;
      }

      const res = new EventEmitter();
      res.statusCode = statusCode;
      res.destroy = () => {
        destroyed = true;
      };
      setImmediate(() => {
        onResponse(res);
        for (const c of chunks) {
          if (destroyed) break;
          res.emit('data', c);
        }
        if (destroyed) {
          res.emit('close');
        } else {
          res.emit('end');
        }
      });
    };
    return req;
  };
}

async function runSsrfUnitTests() {
  // 1. Blocked IPv4 & IPv6 addresses
  for (const ip of [
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.10',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
  ]) {
    assert.strictEqual(isBlockedIpAddress(ip), true, `Expected blocked IP: ${ip}`);
  }
  assert.strictEqual(isBlockedIpAddress('93.184.216.34'), false);
  assert.strictEqual(isBlockedIpAddress('2606:2800:220:1:248:1893:25c8:1946'), false);
  console.log('PASS SSRF-1: Loopback, private, link-local, metadata, multicast, and IPv6 addresses blocked');

  // 2. Protocol, credentials, and blocked hostnames
  for (const badUrl of [
    'ftp://example.com/health',
    'file:///etc/passwd',
    'https://user:pass@example.com/health',
    'http://localhost:3000/health',
    'http://sub.localhost/health',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://127.0.0.1:8080/health',
    'http://[::1]:8080/health',
    'http://169.254.169.254/latest/meta-data/',
  ]) {
    assert.throws(() => parseAndValidateHttpUrl(badUrl), `Expected rejection for ${badUrl}`);
  }
  assert.ok(parseAndValidateHttpUrl('https://example.com/health'));
  assert.ok(parseAndValidateHttpUrl('http://example.com/health'));
  console.log('PASS SSRF-2: Non-HTTP(S), embedded creds, localhost, metadata, and literal private IPs rejected');

  // 3. DNS resolving to prohibited IP (including mixed public + private) rejected
  await assert.rejects(() =>
    resolveAndValidateTarget('https://rebind.example.com/health', {
      lookupFn: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ],
    })
  );
  const resolved = await resolveAndValidateTarget('https://ok.example.com/health', {
    lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
  });
  assert.strictEqual(resolved.pinnedAddress, '93.184.216.34');
  console.log('PASS SSRF-3: DNS validation rejects mixed prohibited records and pins validated IP');

  // 4. Healthy 2xx, unhealthy 503, redirect NOT followed, timeout, oversized, network failure
  const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

  const healthy = await performSafeHealthCheck('https://ok.example.com/health', {
    lookupFn: publicLookup,
    requestImpl: makeMockRequestImpl({ statusCode: 200, chunks: [Buffer.from('ok')] }),
  });
  assert.strictEqual(healthy.status, 'HEALTHY');
  assert.strictEqual(healthy.statusCode, 200);

  const unhealthy = await performSafeHealthCheck('https://ok.example.com/health', {
    lookupFn: publicLookup,
    requestImpl: makeMockRequestImpl({ statusCode: 503 }),
  });
  assert.strictEqual(unhealthy.status, 'UNHEALTHY');
  assert.strictEqual(unhealthy.statusCode, 503);

  const redirect = await performSafeHealthCheck('https://ok.example.com/health', {
    lookupFn: publicLookup,
    requestImpl: makeMockRequestImpl({ statusCode: 302 }),
  });
  assert.strictEqual(redirect.status, 'UNHEALTHY');
  assert.strictEqual(redirect.statusCode, 302);
  assert.strictEqual(redirect.reason, 'redirect_not_followed');

  const timeout = await performSafeHealthCheck('https://ok.example.com/health', {
    lookupFn: publicLookup,
    timeoutMs: 25,
    requestImpl: makeMockRequestImpl({ delayMs: 20 }),
  });
  assert.strictEqual(timeout.status, 'UNHEALTHY');
  assert.strictEqual(timeout.reason, 'timeout');

  const oversized = await performSafeHealthCheck('https://ok.example.com/health', {
    lookupFn: publicLookup,
    maxResponseBytes: 16,
    requestImpl: makeMockRequestImpl({ statusCode: 200, chunks: [Buffer.alloc(64, 'a')] }),
  });
  assert.strictEqual(oversized.status, 'UNHEALTHY');
  assert.strictEqual(oversized.reason, 'response_too_large');

  const netFail = await performSafeHealthCheck('https://ok.example.com/health', {
    lookupFn: publicLookup,
    requestImpl: makeMockRequestImpl({ error: new Error('ECONNREFUSED 10.0.0.5') }),
  });
  assert.strictEqual(netFail.status, 'UNHEALTHY');
  assert.strictEqual(netFail.statusCode, null);
  assert.strictEqual(netFail.reason, 'network_error');
  assert.strictEqual(JSON.stringify(netFail).includes('10.0.0.5'), false);
  console.log('PASS SSRF-4: 2xx/503/302-no-redirect/timeout/oversized/network-error handled and sanitized');
}

async function run() {
  await runSsrfUnitTests();

  const userIds = [];
  const projectIds = [];
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const [owner, member, viewer, otherOwner, superAdmin] = await Promise.all([
      prisma.user.create({ data: { email: `${TAG}-owner@test.local`, name: 'Owner' } }),
      prisma.user.create({ data: { email: `${TAG}-member@test.local`, name: 'Member' } }),
      prisma.user.create({ data: { email: `${TAG}-viewer@test.local`, name: 'Viewer' } }),
      prisma.user.create({ data: { email: `${TAG}-other@test.local`, name: 'Other' } }),
      prisma.user.create({
        data: { email: `${TAG}-sa@test.local`, name: 'SA', role: 'SUPER_ADMIN' },
      }),
    ]);
    userIds.push(owner.id, member.id, viewer.id, otherOwner.id, superAdmin.id);

    const ownerToken = signAccessToken({ sub: owner.id });
    const memberToken = signAccessToken({ sub: member.id });
    const viewerToken = signAccessToken({ sub: viewer.id });
    const otherToken = signAccessToken({ sub: otherOwner.id });
    const saToken = signAccessToken({ sub: superAdmin.id });

    const [p1, p2] = await Promise.all([
      prisma.project.create({
        data: {
          userId: owner.id,
          name: `${TAG}-P1`,
          members: {
            create: [
              { userId: owner.id, role: 'OWNER' },
              { userId: member.id, role: 'MEMBER' },
              { userId: viewer.id, role: 'VIEWER' },
            ],
          },
        },
      }),
      prisma.project.create({
        data: {
          userId: otherOwner.id,
          name: `${TAG}-P2`,
          members: { create: [{ userId: otherOwner.id, role: 'OWNER' }] },
        },
      }),
    ]);
    projectIds.push(p1.id, p2.id);

    // 1. Application creation, validation, duplicate slug, and role enforcement
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications`, memberToken, { name: 'Web', slug: 'web' })).status,
      403
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications`, saToken, { name: 'Web', slug: 'web' })).status,
      404
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications`, ownerToken, { name: 'Web', slug: 'INVALID SLUG' })).status,
      400
    );

    const createApp = await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications`, ownerToken, {
      name: 'Web App',
      slug: 'web-app',
      description: 'Main frontend',
    });
    assert.strictEqual(createApp.status, 201);
    const appId = createApp.body.data.application.id;

    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications`, ownerToken, { name: 'Dup', slug: 'web-app' })).status,
      409
    );

    // Read & cross-project IDOR
    const listApps = await api(baseUrl, 'GET', `/api/projects/${p1.id}/applications`, viewerToken);
    assert.strictEqual(listApps.status, 200);
    assert.strictEqual(listApps.body.data.applications.length, 1);
    assert.strictEqual(
      (await api(baseUrl, 'GET', `/api/projects/${p2.id}/applications/${appId}`, otherToken)).status,
      404
    );

    // Update rejects immutable projectId/slug
    assert.strictEqual(
      (await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/applications/${appId}`, ownerToken, { slug: 'hacked' })).status,
      400
    );
    const updApp = await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/applications/${appId}`, ownerToken, {
      name: 'Web App v2',
    });
    assert.strictEqual(updApp.status, 200);
    assert.strictEqual(updApp.body.data.application.name, 'Web App v2');
    console.log('PASS API-1: Application CRUD, duplicate slug, immutable fields, RBAC, SUPER_ADMIN, IDOR verified');

    // 2. Environment CRUD, URL validation, forbidden health fields, duplicate name
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications/${appId}/environments`, memberToken, { name: 'prod', type: 'PRODUCTION' })).status,
      403
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications/${appId}/environments`, ownerToken, { name: 'prod', type: 'INVALID' })).status,
      400
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications/${appId}/environments`, ownerToken, { name: 'prod', type: 'PRODUCTION', url: 'http://127.0.0.1:8080' })).status,
      400
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications/${appId}/environments`, ownerToken, { name: 'prod', type: 'PRODUCTION', lastHealthStatus: 'HEALTHY' })).status,
      400
    );

    const createEnv = await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications/${appId}/environments`, ownerToken, {
      name: 'production',
      type: 'PRODUCTION',
      url: 'https://example.com',
      healthCheckUrl: 'https://example.com/health',
    });
    assert.strictEqual(createEnv.status, 201);
    const envId = createEnv.body.data.environment.id;

    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications/${appId}/environments`, ownerToken, { name: 'production', type: 'PRODUCTION' })).status,
      409
    );
    assert.strictEqual(
      (await api(baseUrl, 'PATCH', `/api/projects/${p2.id}/applications/${appId}/environments/${envId}`, otherToken, { name: 'x' })).status,
      404
    );
    const listEnvs = await api(baseUrl, 'GET', `/api/projects/${p1.id}/applications/${appId}/environments`, viewerToken);
    assert.strictEqual(listEnvs.status, 200);
    assert.strictEqual(listEnvs.body.data.environments.length, 1);
    console.log('PASS API-2: Environment CRUD, URL/SSRF validation, forbidden health fields, duplicate name, IDOR verified');

    // 3. Health check role & persistence (controlled mock fn) + inactive check
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/applications/${appId}/environments/${envId}/health-check`, viewerToken)).status,
      403
    );

    const checked = await applicationService.runEnvironmentHealthCheck(p1.id, appId, envId, {
      healthCheckFn: async () => ({
        status: 'HEALTHY',
        statusCode: 200,
        checkedAt: new Date('2026-12-26T10:00:00Z'),
        reason: 'ok',
      }),
    });
    assert.strictEqual(checked.status, 'HEALTHY');
    assert.strictEqual(checked.statusCode, 200);

    // Deactivate environment → health check rejected (409)
    await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/applications/${appId}/environments/${envId}`, ownerToken, { isActive: false });
    await assert.rejects(
      () => applicationService.runEnvironmentHealthCheck(p1.id, appId, envId),
      (err) => err.statusCode === 409
    );
    console.log('PASS API-3: Health-check RBAC, persistence, and inactive-environment rejection verified');

    console.log('\nALL DAY 11 STAGE 3 APPLICATION & ENVIRONMENT TESTS PASSED!');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (projectIds.length > 0) {
      await prisma.project.deleteMany({ where: { id: { in: projectIds } } }).catch(() => {});
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error('APPLICATION TEST FAILED:', err);
  process.exit(1);
});
