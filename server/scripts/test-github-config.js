/**
 * Unit tests for Day 7 Stage 1: GitHub App config validation, RS256 App JWT
 * generation, and in-memory installation access-token caching.
 *
 * Uses an ephemeral RSA keypair and mocked fetch — no real GitHub credentials required.
 *
 * Run:
 *   npm run test:github --prefix server
 */

const assert = require('assert');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const env = require('../src/config/env');
const {
  GITHUB_APP_JWT_ALGORITHM,
  TOKEN_REFRESH_BUFFER_MS,
  generateAppJwt,
  getInstallationAccessToken,
  invalidateInstallationToken,
  clearInstallationTokenCache,
} = require('../src/config/github');

function saveGitHubEnv() {
  return {
    githubAppId: env.githubAppId,
    githubAppSlug: env.githubAppSlug,
    githubAppPrivateKey: env.githubAppPrivateKey,
    githubWebhookSecret: env.githubWebhookSecret,
  };
}

function restoreGitHubEnv(saved) {
  Object.assign(env, saved);
}

async function run() {
  const savedEnv = saveGitHubEnv();
  const capturedLogs = [];
  const origLog = console.log;
  const origErr = console.error;

  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const escapedPrivateKey = privateKey.replace(/\n/g, '\\n');
  const fakeWebhookSecret = 'test-webhook-secret-placeholder';
  const fakeToken1 = 'ghs_test_token_one_do_not_log';
  const fakeToken2 = 'ghs_test_token_two_do_not_log';

  console.log = (...args) => capturedLogs.push(args.join(' '));
  console.error = (...args) => capturedLogs.push(args.join(' '));

  try {
    // 1. Missing GitHub configuration fails cleanly
    env.githubAppId = '';
    env.githubAppSlug = '';
    env.githubAppPrivateKey = '';
    env.githubWebhookSecret = '';
    assert.throws(() => env.validateGitHubConfig(), /GITHUB_APP_ID/);
    origLog('PASS 1: Missing GitHub configuration rejected');

    // 2. Invalid App ID rejected
    env.githubAppId = 'not-a-number';
    env.githubAppSlug = 'devopshub-test-app';
    env.githubAppPrivateKey = env.normalizePrivateKey(escapedPrivateKey);
    env.githubWebhookSecret = fakeWebhookSecret;
    assert.throws(() => env.validateGitHubConfig(), /positive integer/i);
    env.githubAppId = '0';
    assert.throws(() => env.validateGitHubConfig(), /positive integer/i);
    origLog('PASS 2: Invalid GITHUB_APP_ID rejected');

    // 3. Invalid private key format and non-RSA key rejected without leaking contents
    env.githubAppId = '123456';
    env.githubAppPrivateKey = 'INVALID_SECRET_KEY_MATERIAL';
    assert.throws(
      () => env.validateGitHubConfig(),
      (err) =>
        /PEM-encoded RSA private key/i.test(err.message) &&
        !err.message.includes('INVALID_SECRET_KEY_MATERIAL')
    );

    const { privateKey: ecPrivateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    env.githubAppPrivateKey = ecPrivateKey;
    assert.throws(
      () => env.validateGitHubConfig(),
      (err) =>
        /PEM-encoded RSA private key/i.test(err.message) &&
        !err.message.includes(ecPrivateKey.slice(0, 20))
    );
    origLog('PASS 3: Invalid and non-RSA private keys rejected without leaking contents');

    // 4. Escaped \n normalized; App JWT signed with RS256 and valid claims
    env.githubAppPrivateKey = env.normalizePrivateKey(escapedPrivateKey);
    assert.ok(env.githubAppPrivateKey.includes('\n'));
    assert.ok(!env.githubAppPrivateKey.includes('\\n'));

    const beforeSec = Math.floor(Date.now() / 1000);
    const appJwt = generateAppJwt();
    const afterSec = Math.floor(Date.now() / 1000);

    const decoded = jwt.verify(appJwt, publicKey, {
      algorithms: [GITHUB_APP_JWT_ALGORITHM],
    });
    assert.strictEqual(decoded.iss, '123456');
    assert.ok(decoded.iat <= beforeSec, 'iat should be backdated for clock skew');
    assert.ok(
      decoded.exp - afterSec <= 10 * 60,
      'exp must be no more than 10 minutes in the future'
    );
    assert.ok(decoded.exp > afterSec, 'exp must be in the future');
    origLog('PASS 4: RS256 App JWT signed with valid iss, iat, and exp claims');

    // 5. Invalid installation ID rejected before any API call
    let fetchCalls = 0;
    const mockFetchFactory = (tokenValue, expiresAtIso, status = 201) => async (url, opts) => {
      fetchCalls += 1;
      assert.ok(url.startsWith('https://api.github.com/app/installations/'));
      assert.ok(opts.headers.Authorization.startsWith('Bearer '));
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => ({ token: tokenValue, expires_at: expiresAtIso }),
      };
    };

    await assert.rejects(
      () => getInstallationAccessToken('bad-id', { fetchImpl: mockFetchFactory(fakeToken1, new Date().toISOString()) }),
      (err) => err.statusCode === 400
    );
    assert.strictEqual(fetchCalls, 0);
    origLog('PASS 5: Invalid installation ID rejected before calling GitHub API');

    // 6. Installation token caching reuses valid token
    clearInstallationTokenCache();
    const baseNow = Date.now();
    const oneHourLater = new Date(baseNow + 60 * 60 * 1000).toISOString();
    const fetchOne = mockFetchFactory(fakeToken1, oneHourLater);

    const t1 = await getInstallationAccessToken('987654', {
      fetchImpl: fetchOne,
      nowMs: baseNow,
    });
    const t2 = await getInstallationAccessToken('987654', {
      fetchImpl: fetchOne,
      nowMs: baseNow + 10 * 60 * 1000,
    });
    assert.strictEqual(t1, fakeToken1);
    assert.strictEqual(t2, fakeToken1);
    assert.strictEqual(fetchCalls, 1, 'Expected cached token reuse');
    origLog('PASS 6: Valid installation token reused from cache');

    // 7. Refresh triggered ~5 minutes before expiry
    const twoHoursLater = new Date(baseNow + 2 * 60 * 60 * 1000).toISOString();
    const fetchTwo = mockFetchFactory(fakeToken2, twoHoursLater);
    const nearExpiryNow =
      Date.parse(oneHourLater) - TOKEN_REFRESH_BUFFER_MS + 1000;
    const t3 = await getInstallationAccessToken('987654', {
      fetchImpl: fetchTwo,
      nowMs: nearExpiryNow,
    });
    assert.strictEqual(t3, fakeToken2);
    assert.strictEqual(fetchCalls, 2, 'Expected refresh inside 5-minute buffer');
    origLog('PASS 7: Token refreshed proactively inside 5-minute expiry buffer');

    // 8. Cache invalidation forces refresh
    invalidateInstallationToken('987654');
    const t4 = await getInstallationAccessToken('987654', {
      fetchImpl: fetchOne,
      nowMs: baseNow,
    });
    assert.strictEqual(t4, fakeToken1);
    assert.strictEqual(fetchCalls, 3, 'Expected refresh after invalidation');
    origLog('PASS 8: Cache invalidation forces fresh token fetch');

    // 9. GitHub API error handling (404, 429, 500, network error) without leaking tokens
    clearInstallationTokenCache();
    for (const [status, expectedCode] of [
      [404, 404],
      [401, 502],
      [429, 429],
      [500, 502],
    ]) {
      await assert.rejects(
        () =>
          getInstallationAccessToken('111222', {
            fetchImpl: mockFetchFactory('secret', oneHourLater, status),
          }),
        (err) =>
          err.statusCode === expectedCode &&
          !err.message.includes('secret') &&
          !err.message.includes(privateKey.slice(0, 20))
      );
    }
    await assert.rejects(
      () =>
        getInstallationAccessToken('111222', {
          fetchImpl: async () => {
            throw new Error('ECONNRESET');
          },
        }),
      (err) => err.statusCode === 502
    );
    origLog('PASS 9: GitHub API and network errors mapped safely');

    // 10. Concurrent requests deduplicate into a single GitHub API call & failed requests retry cleanly
    clearInstallationTokenCache();
    let concurrentCalls = 0;
    const delayedFetch = async () => {
      concurrentCalls += 1;
      await new Promise((r) => setTimeout(r, 30));
      return {
        ok: true,
        status: 201,
        json: async () => ({ token: fakeToken1, expires_at: oneHourLater }),
      };
    };
    const [ct1, ct2, ct3] = await Promise.all([
      getInstallationAccessToken('555666', { fetchImpl: delayedFetch, nowMs: baseNow }),
      getInstallationAccessToken('555666', { fetchImpl: delayedFetch, nowMs: baseNow }),
      getInstallationAccessToken('555666', { fetchImpl: delayedFetch, nowMs: baseNow }),
    ]);
    assert.strictEqual(ct1, fakeToken1);
    assert.strictEqual(ct2, fakeToken1);
    assert.strictEqual(ct3, fakeToken1);
    assert.strictEqual(concurrentCalls, 1, 'Expected single GitHub API call for concurrent requests');

    clearInstallationTokenCache();
    let attempt = 0;
    const flakyFetch = async () => {
      attempt += 1;
      if (attempt === 1) {
        return { ok: false, status: 500, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 201,
        json: async () => ({ token: fakeToken2, expires_at: oneHourLater }),
      };
    };
    await assert.rejects(
      () => getInstallationAccessToken('777888', { fetchImpl: flakyFetch, nowMs: baseNow }),
      (err) => err.statusCode === 502
    );
    const retryTok = await getInstallationAccessToken('777888', { fetchImpl: flakyFetch, nowMs: baseNow });
    assert.strictEqual(retryTok, fakeToken2);
    assert.strictEqual(attempt, 2, 'Expected retry after failed in-flight request');
    origLog('PASS 10: Concurrent token requests deduplicated & failed in-flight cleared for retry');

    // 11. Malformed or expired token responses rejected without caching
    clearInstallationTokenCache();
    const expiredIso = new Date(baseNow - 60 * 1000).toISOString();
    for (const payload of [
      { token: '', expires_at: oneHourLater },
      { token: fakeToken1, expires_at: 'not-a-date' },
      { token: fakeToken1, expires_at: expiredIso },
    ]) {
      let badCalls = 0;
      const badFetch = async () => {
        badCalls += 1;
        return { ok: true, status: 201, json: async () => payload };
      };
      await assert.rejects(
        () => getInstallationAccessToken('999000', { fetchImpl: badFetch, nowMs: baseNow }),
        (err) =>
          err.statusCode === 502 &&
          !err.message.includes(fakeToken1)
      );
      assert.strictEqual(badCalls, 1);
    }
    origLog('PASS 11: Missing token, invalid expires_at, and expired responses rejected without caching');

    // 12. Verify no secrets or tokens leaked in logs
    const allLogs = capturedLogs.join('\n');
    assert.ok(!allLogs.includes(fakeToken1));
    assert.ok(!allLogs.includes(fakeToken2));
    assert.ok(!allLogs.includes(privateKey.slice(0, 30)));
    assert.ok(!allLogs.includes(fakeWebhookSecret));
    origLog('PASS 12: No tokens, keys, or secrets leaked to logs');

    // 13. All supported private-key formats parse & sign valid RS256 JWTs
    const escapedCrlfKey = privateKey.replace(/\n/g, '\\r\\n');
    const wrappedEscapedKey = `"${escapedPrivateKey}"`;
    const base64Key = `base64:${Buffer.from(privateKey, 'utf8').toString('base64')}`;
    const base64WithWhitespace = `BASE64: ${Buffer.from(privateKey, 'utf8').toString('base64').replace(/(.{40})/g, '$1\n')}`;

    for (const [label, candidate] of [
      ['multiline PEM', privateKey],
      ['escaped \\n PEM', escapedPrivateKey],
      ['escaped \\r\\n PEM', escapedCrlfKey],
      ['quoted escaped \\n PEM', wrappedEscapedKey],
      ['base64: PEM', base64Key],
      ['BASE64: with whitespace', base64WithWhitespace],
    ]) {
      env.githubAppPrivateKey = env.normalizePrivateKey(candidate);
      assert.doesNotThrow(() => env.validateGitHubConfig(), `Expected ${label} to validate`);
      const signed = generateAppJwt();
      const verified = jwt.verify(signed, publicKey, {
        algorithms: [GITHUB_APP_JWT_ALGORITHM],
      });
      assert.strictEqual(verified.iss, '123456', `Expected valid iss for ${label}`);
    }

    // Invalid base64 value returns empty string and triggers safe error without leaking value
    const badBase64 = 'base64:NOT_VALID_BASE64!!!';
    env.githubAppPrivateKey = env.normalizePrivateKey(badBase64);
    assert.strictEqual(env.githubAppPrivateKey, '');
    assert.throws(
      () => env.validateGitHubConfig(),
      (err) =>
        /GITHUB_APP_PRIVATE_KEY/.test(err.message) &&
        !err.message.includes('NOT_VALID_BASE64')
    );

    // Valid base64 wrapping non-RSA key is still rejected safely
    const base64Ec = `base64:${Buffer.from(ecPrivateKey, 'utf8').toString('base64')}`;
    env.githubAppPrivateKey = env.normalizePrivateKey(base64Ec);
    assert.throws(
      () => env.validateGitHubConfig(),
      (err) =>
        /PEM-encoded RSA private key/i.test(err.message) &&
        !err.message.includes(base64Ec.slice(0, 24))
    );
    origLog('PASS 13: Multiline, escaped \\n/\\r\\n, quoted, and base64: private-key formats validated & invalid inputs rejected safely');

    // 14. Safe diagnostic helper reports metadata for missing, malformed, and valid Base64 without leaking secrets
    const diagMissing = env.diagnoseGitHubPrivateKey('');
    assert.strictEqual(diagMissing.exists, false);
    assert.strictEqual(diagMissing.base64DecodedOk, null);
    assert.strictEqual(diagMissing.cryptoValid, false);

    const diagBadB64 = env.diagnoseGitHubPrivateKey('base64:NOT_VALID_SECRET_B64!!!');
    assert.strictEqual(diagBadB64.exists, true);
    assert.strictEqual(diagBadB64.hasBase64Prefix, true);
    assert.strictEqual(diagBadB64.base64DecodedOk, false);
    assert.strictEqual(diagBadB64.cryptoValid, false);
    assert.ok(!JSON.stringify(diagBadB64).includes('NOT_VALID_SECRET_B64'));

    const diagValidB64 = env.diagnoseGitHubPrivateKey(base64Key);
    assert.strictEqual(diagValidB64.exists, true);
    assert.strictEqual(diagValidB64.hasBase64Prefix, true);
    assert.strictEqual(diagValidB64.base64DecodedOk, true);
    assert.strictEqual(diagValidB64.hasPemHeader, true);
    assert.strictEqual(diagValidB64.hasPemFooter, true);
    assert.strictEqual(diagValidB64.cryptoValid, true);
    assert.strictEqual(diagValidB64.keyType, 'private');
    assert.strictEqual(diagValidB64.asymmetricKeyType, 'rsa');
    assert.ok(!JSON.stringify(diagValidB64).includes(base64Key.slice(10, 30)));
    assert.ok(!JSON.stringify(diagValidB64).includes(privateKey.slice(10, 30)));
    origLog('PASS 14: diagnoseGitHubPrivateKey reports safe metadata without leaking secrets');

    origLog('\nALL DAY 7 STAGE 1 GITHUB TESTS PASSED!');
  } finally {
    console.log = origLog;
    console.error = origErr;
    clearInstallationTokenCache();
    restoreGitHubEnv(savedEnv);
  }
}

run().catch((err) => {
  console.error('GITHUB CONFIG TEST FAILED:', err);
  process.exit(1);
});
