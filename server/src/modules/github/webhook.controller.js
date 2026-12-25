const webhookService = require('./webhook.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function handleWebhook(req, res, next) {
  try {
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
