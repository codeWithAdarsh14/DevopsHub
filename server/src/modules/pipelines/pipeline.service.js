const { prisma } = require('../../config/prisma');
const AppError = require('../../utils/appError');
const { findVerifiedWorkflowInRepository } = require('../github/github.service');

const SAFE_PIPELINE_SELECT = {
  id: true,
  projectId: true,
  name: true,
  provider: true,
  githubWorkflowId: true,
  workflowPath: true,
  branch: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
};

async function assertProjectReadyForPipeline(client, projectId, actorUserId) {
  const project = await client.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      githubRepoId: true,
      repoFullName: true,
      installationId: true,
      installation: {
        select: {
          id: true,
          installationId: true,
          userId: true,
          removedAt: true,
          suspendedAt: true,
        },
      },
    },
  });

  if (!project) {
    throw new AppError('Project not found.', 404);
  }

  if (
    !project.githubRepoId ||
    !project.repoFullName ||
    !project.installationId ||
    !project.installation
  ) {
    throw new AppError(
      'Project must have a linked GitHub repository before creating a pipeline.',
      400
    );
  }

  if (
    project.installation.userId !== actorUserId ||
    project.installation.removedAt !== null
  ) {
    throw new AppError('GitHub installation not found.', 404);
  }

  if (project.installation.suspendedAt !== null) {
    throw new AppError('GitHub installation is suspended.', 409);
  }

  return project;
}

async function createPipeline(
  projectId,
  actorUserId,
  { name, githubWorkflowId, workflowPath, branch },
  { fetchImpl = globalThis.fetch } = {}
) {
  // 1. Pre-check outside transaction so we never hold DB locks during GitHub HTTP calls.
  const project = await assertProjectReadyForPipeline(
    prisma,
    projectId,
    actorUserId
  );

  const verifiedWorkflow = await findVerifiedWorkflowInRepository(
    String(project.installation.installationId),
    project.repoFullName,
    { githubWorkflowId, workflowPath, fetchImpl }
  );

  // 2. Re-check repo linkage and installation state inside a short locked transaction
  //    right before inserting to close the TOCTOU window.
  //    Lock order is strictly Project -> GitHubInstallation (no deadlock with
  //    disconnectInstallation, webhooks, unlink, or transferOwnership).
  try {
    return await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw`
        SELECT "id", "installationId", "githubRepoId", "repoFullName"
        FROM "Project"
        WHERE "id" = ${projectId}::uuid
        FOR UPDATE
      `;
      if (!locked || locked.length === 0) {
        throw new AppError('Project not found.', 404);
      }

      const lockedProject = locked[0];
      if (
        !lockedProject.githubRepoId ||
        !lockedProject.repoFullName ||
        !lockedProject.installationId
      ) {
        throw new AppError(
          'Project must have a linked GitHub repository before creating a pipeline.',
          400
        );
      }

      if (
        lockedProject.githubRepoId !== project.githubRepoId ||
        lockedProject.installationId !== project.installationId ||
        lockedProject.repoFullName !== project.repoFullName
      ) {
        throw new AppError(
          'Project repository configuration changed during pipeline creation. Please retry.',
          409
        );
      }

      // Lock the associated GitHubInstallation row so concurrent suspend/remove/disconnect
      // cannot commit between our final check and pipeline insertion.
      const lockedInstallations = await tx.$queryRaw`
        SELECT "id", "userId", "suspendedAt", "removedAt"
        FROM "GitHubInstallation"
        WHERE "id" = ${lockedProject.installationId}::uuid
        FOR UPDATE
      `;
      const lockedInstallation = lockedInstallations?.[0];
      if (
        !lockedInstallation ||
        lockedInstallation.userId !== actorUserId ||
        lockedInstallation.removedAt !== null
      ) {
        throw new AppError('GitHub installation not found.', 404);
      }
      if (lockedInstallation.suspendedAt !== null) {
        throw new AppError('GitHub installation is suspended.', 409);
      }

      return tx.pipeline.create({
        data: {
          projectId,
          name,
          provider: 'GITHUB_ACTIONS',
          githubWorkflowId: verifiedWorkflow.id,
          workflowPath: verifiedWorkflow.path,
          branch,
        },
        select: SAFE_PIPELINE_SELECT,
      });
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new AppError(
        'This GitHub workflow is already configured for a pipeline.',
        409
      );
    }
    throw error;
  }
}

async function listPipelines(projectId) {
  return prisma.pipeline.findMany({
    where: { projectId },
    select: SAFE_PIPELINE_SELECT,
    orderBy: { createdAt: 'desc' },
  });
}

async function getPipelineById(projectId, pipelineId) {
  const pipeline = await prisma.pipeline.findFirst({
    where: {
      id: pipelineId,
      projectId,
    },
    select: SAFE_PIPELINE_SELECT,
  });

  if (!pipeline) {
    throw new AppError('Pipeline not found.', 404);
  }

  return pipeline;
}

async function updatePipeline(projectId, pipelineId, data) {
  const existing = await prisma.pipeline.findFirst({
    where: {
      id: pipelineId,
      projectId,
    },
    select: { id: true },
  });

  if (!existing) {
    throw new AppError('Pipeline not found.', 404);
  }

  return prisma.pipeline.update({
    where: { id: existing.id },
    data,
    select: SAFE_PIPELINE_SELECT,
  });
}

async function deactivatePipeline(projectId, pipelineId) {
  const existing = await prisma.pipeline.findFirst({
    where: {
      id: pipelineId,
      projectId,
    },
    select: SAFE_PIPELINE_SELECT,
  });

  if (!existing) {
    throw new AppError('Pipeline not found.', 404);
  }

  if (!existing.isActive) {
    return existing;
  }

  return prisma.pipeline.update({
    where: { id: existing.id },
    data: { isActive: false },
    select: SAFE_PIPELINE_SELECT,
  });
}

const SAFE_EXECUTION_SELECT = {
  id: true,
  pipelineId: true,
  provider: true,
  githubRunId: true,
  runNumber: true,
  runAttempt: true,
  status: true,
  conclusion: true,
  branch: true,
  commitSha: true,
  triggerEvent: true,
  htmlUrl: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
};

function formatExecution(execution) {
  const durationMs =
    execution.startedAt && execution.completedAt
      ? Math.max(0, execution.completedAt.getTime() - execution.startedAt.getTime())
      : null;

  return {
    ...execution,
    durationMs,
  };
}

async function listPipelineExecutions(
  projectId,
  pipelineId,
  { page = 1, limit = 20, status = undefined } = {}
) {
  const pipeline = await prisma.pipeline.findFirst({
    where: {
      id: pipelineId,
      projectId,
    },
    select: { id: true },
  });

  if (!pipeline) {
    throw new AppError('Pipeline not found.', 404);
  }

  const where = {
    pipelineId: pipeline.id,
    ...(status ? { status } : {}),
  };

  const skip = (page - 1) * limit;

  const [executions, totalCount] = await Promise.all([
    prisma.pipelineExecution.findMany({
      where,
      select: SAFE_EXECUTION_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.pipelineExecution.count({ where }),
  ]);

  return {
    executions: executions.map(formatExecution),
    pagination: {
      page,
      limit,
      totalCount,
      hasNextPage: page * limit < totalCount,
    },
  };
}

async function getPipelineExecutionById(projectId, pipelineId, executionId) {
  const execution = await prisma.pipelineExecution.findFirst({
    where: {
      id: executionId,
      pipelineId,
      pipeline: {
        projectId,
      },
    },
    select: SAFE_EXECUTION_SELECT,
  });

  if (!execution) {
    throw new AppError('Pipeline execution not found.', 404);
  }

  return formatExecution(execution);
}

module.exports = {
  SAFE_PIPELINE_SELECT,
  SAFE_EXECUTION_SELECT,
  createPipeline,
  listPipelines,
  getPipelineById,
  updatePipeline,
  deactivatePipeline,
  listPipelineExecutions,
  getPipelineExecutionById,
};

