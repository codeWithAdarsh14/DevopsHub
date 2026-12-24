function serializeBigInt(value) {
  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (value instanceof Date) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(serializeBigInt);
  }

  const serialized = {};
  for (const [key, entry] of Object.entries(value)) {
    serialized[key] = serializeBigInt(entry);
  }
  return serialized;
}

function sendSuccess(res, { statusCode = 200, message = 'Success', data = null } = {}) {
  return res.status(statusCode).json({
    success: true,
    message,
    data: serializeBigInt(data),
  });
}

function sendError(res, { statusCode = 500, message = 'Internal Server Error', errors = null } = {}) {
  const payload = {
    success: false,
    message,
  };

  if (errors !== null) {
    payload.errors = serializeBigInt(errors);
  }

  return res.status(statusCode).json(payload);
}

module.exports = {
  serializeBigInt,
  sendSuccess,
  sendError,
};
