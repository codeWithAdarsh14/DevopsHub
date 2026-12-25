const pipelineService = require('./pipeline.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function createPipeline(req, res, next) {
  try {
    const pipeline = await pipelineService.createPipeline(
      req.params.projectId,
      req.user.id,
      req.body
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Pipeline created successfully',
      data: { pipeline },
    });
  } catch (error) {
    return next(error);
  }
}

async function listPipelines(req, res, next) {
  try {
    const pipelines = await pipelineService.listPipelines(req.params.projectId);
    return sendSuccess(res, {
      message: 'Pipelines retrieved successfully',
      data: { pipelines },
    });
  } catch (error) {
    return next(error);
  }
}

async function getPipeline(req, res, next) {
  try {
    const pipeline = await pipelineService.getPipelineById(
      req.params.projectId,
      req.params.pipelineId
    );
    return sendSuccess(res, {
      message: 'Pipeline retrieved successfully',
      data: { pipeline },
    });
  } catch (error) {
    return next(error);
  }
}

async function updatePipeline(req, res, next) {
  try {
    const pipeline = await pipelineService.updatePipeline(
      req.params.projectId,
      req.params.pipelineId,
      req.body
    );
    return sendSuccess(res, {
      message: 'Pipeline updated successfully',
      data: { pipeline },
    });
  } catch (error) {
    return next(error);
  }
}

async function deactivatePipeline(req, res, next) {
  try {
    const pipeline = await pipelineService.deactivatePipeline(
      req.params.projectId,
      req.params.pipelineId
    );
    return sendSuccess(res, {
      message: 'Pipeline deactivated successfully',
      data: { pipeline },
    });
  } catch (error) {
    return next(error);
  }
}

async function listExecutions(req, res, next) {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 20;
    const status =
      typeof req.query.status === 'string' && req.query.status.trim()
        ? req.query.status.trim().toUpperCase()
        : undefined;

    const result = await pipelineService.listPipelineExecutions(
      req.params.projectId,
      req.params.pipelineId,
      { page, limit, status }
    );
    return sendSuccess(res, {
      message: 'Pipeline executions retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

async function getExecution(req, res, next) {
  try {
    const execution = await pipelineService.getPipelineExecutionById(
      req.params.projectId,
      req.params.pipelineId,
      req.params.executionId
    );
    return sendSuccess(res, {
      message: 'Pipeline execution retrieved successfully',
      data: { execution },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createPipeline,
  listPipelines,
  getPipeline,
  updatePipeline,
  deactivatePipeline,
  listExecutions,
  getExecution,
};

