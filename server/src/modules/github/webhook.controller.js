const env = require('../../config/env');
const { getWebhookQueue } = require('../../queues/webhook.queue');
const webhookService = require('./webhook.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function handleWebhook(req, res, next) {
  try {
    if (env.enableWebhookQueue) {
      const result = await webhookService.enqueueWebhook({
        rawBody: req.body,
        signatureHeader: req.headers['x-hub-signature-256'],
        deliveryId: req.headers['x-github-delivery'],
        event: req.headers['x-github-event'],
        queue: getWebhookQueue(),
      });

      const statusCode = result.httpStatus || 202;
      const { httpStatus, ...data } = result;
      return sendSuccess(res, {
        statusCode,
        message:
          statusCode === 200
            ? 'Duplicate webhook delivery acknowledged'
            : result.duplicate
              ? 'Webhook delivery already queued'
              : 'Webhook delivery accepted for processing',
        data,
      });
    }

    const result = await webhookService.processWebhook({
      rawBody: req.body,
      signatureHeader: req.headers['x-hub-signature-256'],
      deliveryId: req.headers['x-github-delivery'],
      event: req.headers['x-github-event'],
    });

    return sendSuccess(res, {
      message: result.duplicate
        ? 'Duplicate webhook delivery acknowledged'
        : 'Webhook delivery processed',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  handleWebhook,
};
