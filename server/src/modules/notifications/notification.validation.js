const { isValidUuid } = require('../../utils/validators');

const MAX_PAGE_LIMIT = 100;

function validateNotificationIdParam(params) {
  if (!isValidUuid(params?.notificationId)) {
    return ['Invalid notificationId UUID.'];
  }
  return null;
}

function validateListNotificationsQuery(query) {
  const errors = [];
  if (!query || typeof query !== 'object') {
    return null;
  }

  if (query.page !== undefined && query.page !== '') {
    const page = Number(query.page);
    if (!Number.isInteger(page) || page < 1) {
      errors.push('page must be a positive integer.');
    }
  }

  if (query.limit !== undefined && query.limit !== '') {
    const limit = Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
      errors.push(`limit must be an integer between 1 and ${MAX_PAGE_LIMIT}.`);
    }
  }

  if (query.unreadOnly !== undefined && query.unreadOnly !== '') {
    const raw = String(query.unreadOnly).trim().toLowerCase();
    if (raw !== 'true' && raw !== 'false') {
      errors.push('unreadOnly must be true or false.');
    }
  }

  return errors.length > 0 ? errors : null;
}

module.exports = {
  MAX_PAGE_LIMIT,
  validateNotificationIdParam,
  validateListNotificationsQuery,
};
