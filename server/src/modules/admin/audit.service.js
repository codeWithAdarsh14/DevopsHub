const { prisma } = require('../../config/prisma');

async function logAuditEvent(
  { actorId = null, action, targetType, targetId = null, metadata = null },
  tx = prisma
) {
  return tx.auditLog.create({
    data: {
      actorId,
      action,
      targetType,
      targetId,
      metadata,
    },
  });
}

module.exports = {
  logAuditEvent,
};
