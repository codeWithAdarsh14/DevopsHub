const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');
const AppError = require('../../utils/appError');

const HEALTH_CHECK_TIMEOUT_MS = 5000;
const MAX_RESPONSE_BYTES = 64 * 1024; // 64 KB
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata.goog',
]);

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return null;
  }
  return (
    ((parts[0] << 24) >>> 0) +
    ((parts[1] << 16) >>> 0) +
    ((parts[2] << 8) >>> 0) +
    (parts[3] >>> 0)
  );
}

function inCidr4(ipInt, baseIp, prefixLen) {
  const baseInt = ipv4ToInt(baseIp);
  if (baseInt === null || ipInt === null) {
    return false;
  }
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function isBlockedIpv4(ip) {
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) {
    return true;
  }
  return (
    inCidr4(ipInt, '0.0.0.0', 8) || // Unspecified / "this network"
    inCidr4(ipInt, '10.0.0.0', 8) || // Private RFC1918
    inCidr4(ipInt, '100.64.0.0', 10) || // Carrier-grade NAT
    inCidr4(ipInt, '127.0.0.0', 8) || // Loopback
    inCidr4(ipInt, '169.254.0.0', 16) || // Link-local & AWS/Azure/GCP metadata
    inCidr4(ipInt, '172.16.0.0', 12) || // Private RFC1918
    inCidr4(ipInt, '192.0.0.0', 24) || // IETF protocol assignments
    inCidr4(ipInt, '192.0.2.0', 24) || // TEST-NET-1
    inCidr4(ipInt, '192.168.0.0', 16) || // Private RFC1918
    inCidr4(ipInt, '198.18.0.0', 15) || // Benchmarking
    inCidr4(ipInt, '198.51.100.0', 24) || // TEST-NET-2
    inCidr4(ipInt, '203.0.113.0', 24) || // TEST-NET-3
    inCidr4(ipInt, '224.0.0.0', 4) || // Multicast
    inCidr4(ipInt, '240.0.0.0', 4) || // Reserved
    ip === '255.255.255.255' // Broadcast
  );
}

function expandIpv6(rawIp) {
  const ip = rawIp.split('%')[0].toLowerCase();
  if (ip.includes('.')) {
    const lastColon = ip.lastIndexOf(':');
    const v4Part = ip.slice(lastColon + 1);
    const v4Int = ipv4ToInt(v4Part);
    if (v4Int === null) {
      return null;
    }
    const high = ((v4Int >>> 16) & 0xffff).toString(16);
    const low = (v4Int & 0xffff).toString(16);
    return expandIpv6(`${ip.slice(0, lastColon)}:${high}:${low}`);
  }

  const halves = ip.split('::');
  if (halves.length > 2) {
    return null;
  }
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) {
    return null;
  }
  if (missing < 0) {
    return null;
  }
  const full = [...left, ...Array(missing).fill('0'), ...right];
  return full.map((part) => parseInt(part || '0', 16));
}

function isBlockedIpv6(ip) {
  const normalized = ip.split('%')[0].toLowerCase();

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) {
      return isBlockedIpv4(mapped);
    }
  }

  const parts = expandIpv6(normalized);
  if (!parts || parts.length !== 8 || parts.some((n) => Number.isNaN(n))) {
    return true;
  }

  // :: unspecified
  if (parts.every((n) => n === 0)) {
    return true;
  }
  // ::1 loopback
  if (parts.slice(0, 7).every((n) => n === 0) && parts[7] === 1) {
    return true;
  }
  // ::ffff:0:0/96 IPv4-mapped (hex form)
  if (
    parts.slice(0, 5).every((n) => n === 0) &&
    parts[5] === 0xffff
  ) {
    const b1 = (parts[6] >>> 8) & 0xff;
    const b2 = parts[6] & 0xff;
    const b3 = (parts[7] >>> 8) & 0xff;
    const b4 = parts[7] & 0xff;
    return isBlockedIpv4(`${b1}.${b2}.${b3}.${b4}`);
  }
  // fc00::/7 Unique local address (ULA)
  if ((parts[0] & 0xfe00) === 0xfc00) {
    return true;
  }
  // fe80::/10 Link-local
  if ((parts[0] & 0xffc0) === 0xfe80) {
    return true;
  }
  // ff00::/8 Multicast
  if ((parts[0] & 0xff00) === 0xff00) {
    return true;
  }
  // 2001:db8::/32 Documentation
  if (parts[0] === 0x2001 && parts[1] === 0x0db8) {
    return true;
  }
  // 64:ff9b::/96 NAT64 well-known prefix (can embed private IPv4)
  if (
    parts[0] === 0x0064 &&
    parts[1] === 0xff9b &&
    parts.slice(2, 6).every((n) => n === 0)
  ) {
    return true;
  }

  return false;
}

function isBlockedIpAddress(ip) {
  const ipType = net.isIP(String(ip || '').split('%')[0]);
  if (ipType === 4) {
    return isBlockedIpv4(ip);
  }
  if (ipType === 6) {
    return isBlockedIpv6(ip);
  }
  return true;
}

function parseAndValidateHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new AppError('Invalid URL.', 400);
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError('Invalid URL format.', 400);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError('URL must use http or https protocol.', 400);
  }

  if (parsed.username || parsed.password) {
    throw new AppError('URL must not contain embedded credentials.', 400);
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    throw new AppError('URL must include a valid hostname.', 400);
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new AppError('URL target host is not permitted.', 400);
  }

  if (net.isIP(hostname) && isBlockedIpAddress(hostname)) {
    throw new AppError('URL target address is not permitted.', 400);
  }

  return { parsed, hostname };
}

async function resolveAndValidateTarget(
  rawUrl,
  { lookupFn = (hostname, opts) => dns.promises.lookup(hostname, opts) } = {}
) {
  const { parsed, hostname } = parseAndValidateHttpUrl(rawUrl);

  const ipType = net.isIP(hostname);
  if (ipType === 4 || ipType === 6) {
    if (isBlockedIpAddress(hostname)) {
      throw new AppError('URL target address is not permitted.', 400);
    }
    return {
      parsed,
      hostname,
      pinnedAddress: hostname,
      pinnedFamily: ipType,
    };
  }

  let records;
  try {
    records = await lookupFn(hostname, { all: true, verbatim: true });
  } catch {
    throw new AppError('Health-check target host could not be resolved.', 400);
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new AppError('Health-check target host could not be resolved.', 400);
  }

  for (const rec of records) {
    if (!rec?.address || isBlockedIpAddress(rec.address)) {
      throw new AppError('URL target address is not permitted.', 400);
    }
  }

  return {
    parsed,
    hostname,
    pinnedAddress: records[0].address,
    pinnedFamily: records[0].family || net.isIP(records[0].address),
  };
}

/**
 * Perform a single SSRF-safe HTTP/HTTPS GET health check with:
 * - protocol allowlist (http/https only)
 * - full DNS resolution check against blocked IPv4/IPv6 ranges
 * - pinned-IP custom lookup (prevents DNS rebinding)
 * - no automatic redirect following
 * - strict timeout (5s) and response-size limit (64 KB)
 * Never returns or persists response bodies, headers, or internal IP/DNS errors.
 */
async function performSafeHealthCheck(
  rawUrl,
  {
    timeoutMs = HEALTH_CHECK_TIMEOUT_MS,
    maxResponseBytes = MAX_RESPONSE_BYTES,
    lookupFn,
    requestImpl,
  } = {}
) {
  const target = await resolveAndValidateTarget(rawUrl, { lookupFn });
  const { parsed, hostname, pinnedAddress, pinnedFamily } = target;
  const isHttps = parsed.protocol === 'https:';
  const transport = requestImpl || (isHttps ? https.request : http.request);

  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };

    const requestOptions = {
      protocol: parsed.protocol,
      hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: `${parsed.pathname || '/'}${parsed.search || ''}`,
      method: 'GET',
      agent: false, // Disable connection pooling / proxy reuse
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'DevOpsHub-HealthCheck/1.0',
        Accept: '*/*',
        Host: parsed.host,
      },
      // Pin the exact validated IP so no second DNS lookup (rebinding) can occur.
      lookup: (_host, opts, cb) => {
        if (opts && opts.all) {
          cb(null, [{ address: pinnedAddress, family: pinnedFamily }]);
        } else {
          cb(null, pinnedAddress, pinnedFamily);
        }
      },
    };

    if (isHttps) {
      requestOptions.servername = net.isIP(hostname) ? undefined : hostname;
    }

    let req;
    try {
      req = transport(requestOptions, (res) => {
        const statusCode =
          typeof res.statusCode === 'number' ? res.statusCode : null;
        let receivedBytes = 0;
        let exceeded = false;

        res.on('data', (chunk) => {
          receivedBytes += chunk.length;
          if (receivedBytes > maxResponseBytes) {
            exceeded = true;
            req.destroy();
            res.destroy();
          }
        });

        res.on('end', () => {
          if (exceeded) {
            return done({
              status: 'UNHEALTHY',
              statusCode,
              checkedAt: new Date(),
              reason: 'response_too_large',
            });
          }
          // Do not follow redirects: 3xx is treated as non-2xx (UNHEALTHY).
          const isHealthy = statusCode !== null && statusCode >= 200 && statusCode < 300;
          return done({
            status: isHealthy ? 'HEALTHY' : 'UNHEALTHY',
            statusCode,
            checkedAt: new Date(),
            reason:
              statusCode !== null && statusCode >= 300 && statusCode < 400
                ? 'redirect_not_followed'
                : isHealthy
                  ? 'ok'
                  : 'unexpected_status',
          });
        });

        res.on('close', () => {
          if (exceeded) {
            return done({
              status: 'UNHEALTHY',
              statusCode,
              checkedAt: new Date(),
              reason: 'response_too_large',
            });
          }
          return done({
            status: 'UNHEALTHY',
            statusCode,
            checkedAt: new Date(),
            reason: 'network_error',
          });
        });

        res.on('error', () => {
          done({
            status: 'UNHEALTHY',
            statusCode,
            checkedAt: new Date(),
            reason: 'network_error',
          });
        });
      });
    } catch {
      return done({
        status: 'UNHEALTHY',
        statusCode: null,
        checkedAt: new Date(),
        reason: 'network_error',
      });
    }

    req.on('timeout', () => {
      req.destroy();
      done({
        status: 'UNHEALTHY',
        statusCode: null,
        checkedAt: new Date(),
        reason: 'timeout',
      });
    });

    req.on('error', () => {
      done({
        status: 'UNHEALTHY',
        statusCode: null,
        checkedAt: new Date(),
        reason: 'network_error',
      });
    });

    req.end();
  });
}

module.exports = {
  HEALTH_CHECK_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  isBlockedIpv4,
  isBlockedIpv6,
  isBlockedIpAddress,
  parseAndValidateHttpUrl,
  resolveAndValidateTarget,
  performSafeHealthCheck,
};
