const { prisma } = require('../../config/prisma');

// Time window for recent deployment and pipeline execution counts.
const RECENT_WINDOW_DAYS = 7;

function emptySeverityCounts() {
  return { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
}

async function getProjectObservabilitySummary(
  projectId,
  { windowDays = RECENT_WINDOW_DAYS } = {}
) {
  const windowStart = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

  const [incidentRows, envRows, deploymentRows, executionRows] =
    await Promise.all([
      prisma.incident.groupBy({
        by: ['status', 'severity'],
        where: {
          projectId,
          status: { in: ['OPEN', 'ACKNOWLEDGED'] },
        },
        _count: { _all: true },
      }),
      prisma.environment.groupBy({
        by: ['lastHealthStatus'],
        where: {
          application: { projectId },
        },
        _count: { _all: true },
      }),
      prisma.deployment.groupBy({
        by: ['status'],
        where: {
          projectId,
          createdAt: { gte: windowStart },
        },
        _count: { _all: true },
      }),
      prisma.pipelineExecution.groupBy({
        by: ['status'],
        where: {
          pipeline: { projectId },
          createdAt: { gte: windowStart },
        },
        _count: { _all: true },
      }),
    ]);

  const incidents = {
    OPEN: { total: 0, bySeverity: emptySeverityCounts() },
    ACKNOWLEDGED: { total: 0, bySeverity: emptySeverityCounts() },
  };
  for (const row of incidentRows) {
    const count = row._count._all;
    if (incidents[row.status]) {
      incidents[row.status].total += count;
      incidents[row.status].bySeverity[row.severity] = count;
    }
  }

  const environments = { HEALTHY: 0, UNHEALTHY: 0, UNKNOWN: 0 };
  for (const row of envRows) {
    if (Object.prototype.hasOwnProperty.call(environments, row.lastHealthStatus)) {
      environments[row.lastHealthStatus] = row._count._all;
    }
  }

  const deployments = {
    PENDING: 0,
    IN_PROGRESS: 0,
    SUCCESS: 0,
    FAILURE: 0,
    ROLLED_BACK: 0,
  };
  for (const row of deploymentRows) {
    if (Object.prototype.hasOwnProperty.call(deployments, row.status)) {
      deployments[row.status] = row._count._all;
    }
  }

  const executions = {
    QUEUED: 0,
    IN_PROGRESS: 0,
    SUCCESS: 0,
    FAILURE: 0,
    CANCELLED: 0,
  };
  for (const row of executionRows) {
    if (Object.prototype.hasOwnProperty.call(executions, row.status)) {
      executions[row.status] = row._count._all;
    }
  }

  return {
    projectId,
    window: {
      days: windowDays,
      from: windowStart.toISOString(),
    },
    incidents,
    environments,
    recentDeployments: deployments,
    recentExecutions: executions,
  };
}

module.exports = {
  RECENT_WINDOW_DAYS,
  getProjectObservabilitySummary,
};
